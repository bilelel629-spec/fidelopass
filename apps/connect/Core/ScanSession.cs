using System.Text.Json;
using System.Text.Json.Serialization;

namespace Fidelopass.Connect;

public enum ScanMode { Stamp, Redeem, Inspect }
public enum ScanStatus { Command, TestPassed, Card, Duplicate, Rejected, Failed, Unlinked }

public record ScanSample(string Format, string Payload);
public record ScanCommand(string Label, string Payload, ScanMode Mode);
public record ScanResult(ScanStatus Status, string Message, string Title = "Fidelopass Connect");
public delegate Task<ScanResult> CardHandler(string payload, ScanMode mode, CancellationToken cancellation);

public sealed class ScanSession(CardHandler handleCard, TimeProvider? clock = null)
{
    public static IReadOnlyList<ScanSample> Samples { get; } = Array.AsReadOnly(new[]
    {
        new ScanSample("Code 128", "FPC1-T-128"),
        new ScanSample("QR Code", "FPC1-T-QR"),
        new ScanSample("PDF417", "FPC1-T-PDF"),
        new ScanSample("Aztec", "FPC1-T-AZT"),
    });

    public static IReadOnlyList<ScanCommand> Commands { get; } = LoadCommands();

    private static IReadOnlyList<ScanCommand> LoadCommands()
    {
        using var resource = typeof(ScanSession).Assembly.GetManifestResourceStream("Fidelopass.Connect.Commands.json")
            ?? throw new InvalidOperationException("Commandes Fidelopass introuvables.");
        var options = new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            Converters = { new JsonStringEnumConverter<ScanMode>(allowIntegerValues: false) },
        };
        return Array.AsReadOnly(JsonSerializer.Deserialize<ScanCommand[]>(resource, options)
            ?? throw new InvalidOperationException("Commandes Fidelopass invalides."));
    }

    private readonly TimeProvider time = clock ?? TimeProvider.System;
    private ScanMode mode;
    private long modeStarted;

    // The calling transport processes one complete frame at a time.
    public async Task<ScanResult> ProcessAsync(string payload, ScanSample? expectedTest, CancellationToken cancellation)
    {
        if (expectedTest is not null)
        {
            Reset();
            return payload == expectedTest.Payload
                ? new(ScanStatus.TestPassed, $"Lecture {expectedTest.Format} reçue.")
                : new(ScanStatus.Rejected, $"Scannez l’exemple {expectedTest.Format} sélectionné.");
        }

        if (payload.StartsWith("FPC1-", StringComparison.OrdinalIgnoreCase))
        {
            var command = Commands.FirstOrDefault(entry => entry.Payload == payload);
            if (command is null)
                return new(ScanStatus.Rejected, "Code de configuration ou commande inconnue.");

            mode = command.Mode;
            modeStarted = time.GetTimestamp();
            return new(ScanStatus.Command, command.Mode == ScanMode.Stamp ? "Mode standard : le prochain scan ajoute un tampon." : "Scannez la carte du client dans les 30 secondes.", command.Label);
        }

        var operation = mode != ScanMode.Stamp && time.GetElapsedTime(modeStarted) >= TimeSpan.FromSeconds(30)
            ? ScanMode.Stamp
            : mode;
        Reset();
        return await handleCard(payload, operation, cancellation);
    }

    private void Reset() => mode = ScanMode.Stamp;
}
