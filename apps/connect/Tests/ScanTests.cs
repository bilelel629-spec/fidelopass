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
        using var api = await LinkedAsync(async request =>
        {
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.Equal("https://api.example.test/api/connect/scan", request.RequestUri!.ToString());
            Assert.Equal("saved-token", Assert.Single(request.Headers.GetValues("x-connect-token")));
            using var json = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
            Assert.Equal(value, json.RootElement.GetProperty("code").GetString());
            Assert.Equal("stamp", json.RootElement.GetProperty("mode").GetString());
            return Json(HttpStatusCode.OK, Scan("stamped", 4));
        });
        var result = await new ScanSession(api.ScanAsync).ProcessAsync(value, null, default);
        Assert.Equal(new ScanResult(ScanStatus.Card, "Nadia · 4/10 tampons", "Tampon ajouté"), result);
    }

    [Fact]
    public async Task ALostReplyIsRetriedWithTheSameScanIdentifier()
    {
        var identifiers = new List<string>();
        using var api = await LinkedAsync(async request =>
        {
            using var json = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
            identifiers.Add(json.RootElement.GetProperty("request_id").GetString()!);
            return identifiers.Count switch
            {
                1 => throw new HttpRequestException("coupure"),
                2 => Json(HttpStatusCode.BadGateway, "<html>"),
                _ => Json(HttpStatusCode.OK, Scan("stamped", 4)),
            };
        });
        Assert.Equal("Tampon ajouté", (await api.ScanAsync("FID-DEADBEEF", ScanMode.Stamp, default)).Title);
        Assert.Equal(3, identifiers.Count);
        Assert.Single(identifiers.Distinct());

        await api.ScanAsync("FID-DEADBEEF", ScanMode.Stamp, default);
        Assert.NotEqual(identifiers[0], identifiers[3]);
    }

    [Fact]
    public async Task NoSuccessIsAnnouncedWithoutServerConfirmation()
    {
        int calls = 0;
        using var offline = await LinkedAsync(_ => { calls++; throw new HttpRequestException("coupure"); });
        Assert.Equal(ScanStatus.Failed, (await offline.ScanAsync("FID-DEADBEEF", ScanMode.Stamp, default)).Status);
        Assert.Equal(3, calls);

        foreach (var (code, body, status, title) in new[]
        {
            (HttpStatusCode.OK, Scan("duplicate", 4), ScanStatus.Duplicate, "Passage déjà ajouté"),
            (HttpStatusCode.NotFound, """{"success":false,"error":"Carte client introuvable."}""", ScanStatus.Rejected, "Carte inconnue"),
            (HttpStatusCode.Unauthorized, """{"success":false,"error":"x"}""", ScanStatus.Unlinked, "Caisse non associée"),
            (HttpStatusCode.Conflict, """{"success":false,"error":"x"}""", ScanStatus.Rejected, "Scan refusé"),
            (HttpStatusCode.InternalServerError, "{}", ScanStatus.Failed, "Service indisponible"),
            (HttpStatusCode.OK, "page inattendue", ScanStatus.Failed, "Service indisponible"),
        })
        {
            using var api = await LinkedAsync(_ => Task.FromResult(Json(code, body)));
            var result = await api.ScanAsync("FID-DEADBEEF", ScanMode.Stamp, default);
            Assert.Equal((status, title), (result.Status, result.Title));
        }
    }

    [Fact]
    public async Task ARevokedTillIsReportedButAnOutageKeepsTheLink()
    {
        using var revoked = new ConnectApi(new Uri("https://api.example.test"), new StubHandler(_ =>
            Task.FromResult(Json(HttpStatusCode.Unauthorized, """{"success":false,"error":"Retirée"}"""))));
        Assert.True((await revoked.LinkAsync("saved-token", default)).Unlinked);

        using var offline = new ConnectApi(new Uri("https://api.example.test"),
            new StubHandler(_ => throw new HttpRequestException("coupure")));
        var result = await offline.LinkAsync("saved-token", default);
        Assert.False(result.Unlinked);
        Assert.True(offline.IsLinked);
    }

    [Theory]
    [InlineData("", true)]
    [InlineData("https://api.example.test", true)]
    [InlineData("http://localhost:3001", true)]
    [InlineData("http://api.example.test", false)]
    [InlineData("https://user:pass@api.example.test", false)]
    [InlineData("https://api.example.test/autre", false)]
    [InlineData("ftp://api.example.test", false)]
    public void TheTokenIsOnlySentToASecureServer(string address, bool accepted) =>
        Assert.Equal(accepted, ConnectApi.TryParseServer(address, out _));

    private static async Task<ConnectApi> LinkedAsync(Func<HttpRequestMessage, Task<HttpResponseMessage>> onScan)
    {
        var api = new ConnectApi(new Uri("https://api.example.test"), new StubHandler(request =>
            request.RequestUri!.AbsolutePath == "/api/connect/me"
                ? Task.FromResult(Json(HttpStatusCode.OK, """{"success":true,"data":{"commerce_nom":"Boucherie","point_vente_nom":"Centre","terminal_nom":"Caisse"}}"""))
                : onScan(request)), TimeSpan.Zero);
        Assert.Equal(new ConnectAccount("Boucherie", "Centre", "Caisse"), (await api.LinkAsync("saved-token", default)).Account);
        return api;
    }

    private static string Scan(string status, int score) =>
        """{"success":true,"data":{"status":"STATUS","reward_earned":false,"client":{"nom":"Nadia","type":"tampons","solde":0,"objectif":10,"recompenses":0,"recompense":"Café offert"}}}"""
            .Replace("STATUS", status).Replace("\"solde\":0", $"\"solde\":{score}");

    private static HttpResponseMessage Json(HttpStatusCode status, string body) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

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
