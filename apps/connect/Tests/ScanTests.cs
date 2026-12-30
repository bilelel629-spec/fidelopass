using System.Net;
using System.Text;
using System.Text.Json;
using Fidelopass.Connect;
using Xunit;
using ZXing;

public sealed class ScanTests
{
    [Fact]
    public void FramesKeepDecodedCharactersAcrossReadBoundaries()
    {
        var scans = new List<string>();
        var framer = new ScanFramer();
        framer.Read("000123\r"u8, scans.Add);
        framer.Read("\nFID-DEAD"u8, scans.Add);
        framer.Read("BEEF\n"u8, scans.Add);
        var utf8 = Encoding.UTF8.GetBytes(" Aé Z \r");
        framer.Read(utf8.AsSpan(0, 3), scans.Add);
        framer.Read(utf8.AsSpan(3), scans.Add);
        Assert.Equal(new[] { "000123", "FID-DEADBEEF", " Aé Z " }, scans);
    }

    [Fact]
    public void InvalidFramesAreDiscardedUntilTheNextBoundary()
    {
        var scans = new List<string>();
        var framer = new ScanFramer();
        framer.Read(Encoding.ASCII.GetBytes(new string('A', 9000)), scans.Add);
        framer.Read("FID-BADCODE\n"u8, scans.Add);
        framer.Read(new byte[] { 0xc3, 0x28, 13 }, scans.Add);
        framer.Read(new byte[] { 0x1b, 0x46, 13 }, scans.Add);
        framer.Read("FID-DEADBEEF\r\n"u8, scans.Add);
        Assert.Equal(new[] { "FID-DEADBEEF" }, scans);
    }

    [Fact]
    public async Task EveryPrintedCommandSelectsTheSameOperationInOneAndTwoDimensions()
    {
        var operations = new List<ScanMode>();
        var session = new ScanSession((_, mode, _) =>
        {
            operations.Add(mode);
            return Task.FromResult(new ScanResult(ScanStatus.Card, ""));
        });

        foreach (var command in ScanSession.Commands)
        {
            foreach (var format in new[] { "Code 128", "QR Code" })
            {
                var decoded = Decode(command.Payload, format);
                Assert.Equal(command.Payload, decoded);
                Assert.Equal(ScanStatus.Command, (await session.ProcessAsync(decoded, null, default)).Status);
                await session.ProcessAsync("FID-DEADBEEF", null, default);
                Assert.Equal(command.Mode, operations[^1]);
                await session.ProcessAsync("FID-DEADBEEF", null, default);
                Assert.Equal(ScanMode.Stamp, operations[^1]);
            }
        }
    }

    [Fact]
    public async Task ConfigurationSamplesAndCommandsCannotReachTheCardHandler()
    {
        var session = new ScanSession((_, _, _) => throw new InvalidOperationException("Card handler called in test mode."));
        foreach (var sample in ScanSession.Samples)
        {
            string decoded = Decode(sample.Payload, sample.Format);
            Assert.Equal(sample.Payload, decoded);
            Assert.Equal(ScanStatus.TestPassed, (await session.ProcessAsync(decoded, sample, default)).Status);
            Assert.Equal(ScanStatus.Rejected, (await session.ProcessAsync(decoded, null, default)).Status);
        }
        Assert.Equal(ScanStatus.Rejected, (await session.ProcessAsync("FID-DEADBEEF", ScanSession.Samples[0], default)).Status);
        Assert.Equal(ScanStatus.Rejected, (await session.ProcessAsync("FPC1-C-USE", ScanSession.Samples[0], default)).Status);
    }

    [Theory]
    [InlineData("FID-DEADBEEF")]
    [InlineData("00000000-0000-4000-8000-000000000001")]
    [InlineData("https://example.test/legacy?wallet_code=FID-DEADBEEF")]
    [InlineData("000123")]
    public async Task ApiReceivesDecodedValueAsDataInPostBody(string value)
    {
        using var http = new HttpClient(new StubHandler(async request =>
        {
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.Equal("https://api.example.test/api/scanners/connect/lookup", request.RequestUri!.ToString());
            Assert.Equal("test-scanner-token", Assert.Single(request.Headers.GetValues("x-scanner-token")));
            using var json = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
            Assert.Equal(value, json.RootElement.GetProperty("code").GetString());
            return new HttpResponseMessage(HttpStatusCode.OK);
        })) { BaseAddress = new Uri("https://api.example.test/") };

        var api = new ScannerApi(http, "test-scanner-token");
        var session = new ScanSession(api.LookupAsync);
        Assert.Equal(ScanStatus.Card, (await session.ProcessAsync(value, null, default)).Status);
    }

    private static string Decode(string payload, string format)
    {
        var symbol = CodeSymbols.Render(payload, format);
        var source = new RGBLuminanceSource(symbol.Pixels, symbol.Width, symbol.Height,
            RGBLuminanceSource.BitmapFormat.BGRA32);
        var reader = new BarcodeReaderGeneric();
        reader.Options.TryHarder = true;
        return Assert.IsType<Result>(reader.Decode(source)).Text;
    }

    private sealed class StubHandler(Func<HttpRequestMessage, Task<HttpResponseMessage>> send) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => send(request);
    }
}
