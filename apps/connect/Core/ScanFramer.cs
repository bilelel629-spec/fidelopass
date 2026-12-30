using System.Text;

namespace Fidelopass.Connect;

public sealed class ScanFramer
{
    // Match the lookup API's text limit. Bound bytes separately for UTF-8.
    public const int MaxCharacters = 2048;
    private const int MaxBytes = MaxCharacters * 4;
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private readonly byte[] buffer = new byte[MaxBytes];
    private int length;
    private bool discard;

    public void Read(ReadOnlySpan<byte> bytes, Action<string> onScan)
    {
        foreach (var value in bytes)
        {
            if (value is 13 or 10)
            {
                string? payload = null;
                if (!discard && length > 0)
                {
                    try { payload = Utf8.GetString(buffer, 0, length); }
                    catch (DecoderFallbackException) { }
                }
                length = 0;
                discard = false;
                if (payload is { Length: > 0 and <= MaxCharacters })
                    onScan(payload);
            }
            else if (!discard)
            {
                if (value < 32 || value == 127 || length == buffer.Length)
                    discard = true;
                else
                    buffer[length++] = value;
            }
        }
    }
}
