namespace Fidelopass.Connect;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        using var singleInstance = new Mutex(true, @"Local\Fidelopass.Connect.Prototype", out var ownsInstance);
        if (!ownsInstance) return;

        Application.Run(new SetupForm(
            Environment.GetEnvironmentVariable("FIDELOPASS_CONNECT_API"),
            Environment.GetEnvironmentVariable("FIDELOPASS_CONNECT_SCANNER_TOKEN")));
    }
}
