namespace Fidelopass.Connect;

internal static class Program
{
    public const string BackgroundArgument = "--arriere-plan";

    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        using var singleInstance = new Mutex(true, @"Local\Fidelopass.Connect", out var ownsInstance);
        if (!ownsInstance) return;

        Application.Run(new SetupForm(args.Contains(BackgroundArgument)));
    }
}
