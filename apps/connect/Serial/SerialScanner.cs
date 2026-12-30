using System.IO.Ports;

namespace Fidelopass.Connect;

internal static class SerialScanner
{
    public static string[] GetPorts()
    {
        var ports = OperatingSystem.IsMacOS() ? Directory.GetFiles("/dev", "cu.*") : SerialPort.GetPortNames();
        // Port virtuel des essais sans scannette (apps/connect/Mac/essai.py).
        return Environment.GetEnvironmentVariable("FIDELOPASS_CONNECT_TEST_PORT") is { Length: > 0 } test && File.Exists(test)
            ? [.. ports, test]
            : ports;
    }

    public static Task ListenAsync(string name, int baud, Func<string, Task> onScan,
        Action<bool, string> onStatus, CancellationToken cancellation) => Task.Run(async () =>
    {
        byte[] buffer = new byte[512];
        var scans = new List<string>();
        while (!cancellation.IsCancellationRequested)
        {
            try
            {
                using var port = new SerialPort(name, baud) { ReadTimeout = 500 };
                port.Open();
                var framer = new ScanFramer();
                onStatus(true, $"{name} ouvert · scannez un code pour vérifier la réception.");
                while (!cancellation.IsCancellationRequested)
                {
                    int count;
                    try { count = port.Read(buffer, 0, buffer.Length); }
                    catch (TimeoutException)
                    {
                        if (!GetPorts().Contains(name, StringComparer.OrdinalIgnoreCase))
                            throw new IOException("Port série déconnecté.");
                        continue;
                    }
                    if (count == 0) throw new IOException("Port série déconnecté.");
                    framer.Read(buffer.AsSpan(0, count), scans.Add);
                    foreach (var payload in scans)
                    {
                        cancellation.ThrowIfCancellationRequested();
                        await onScan(payload);
                    }
                    scans.Clear();
                }
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidOperationException)
            {
                scans.Clear();
                onStatus(false, $"{name} indisponible · nouvelle tentative dans 2 secondes.");
                await Task.Delay(TimeSpan.FromSeconds(2), cancellation);
            }
        }
    }, cancellation);
}
