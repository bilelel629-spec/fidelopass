namespace Fidelopass.Connect;

internal static class CodeArtwork
{
    internal static Bitmap Render(string payload, string format)
    {
        var pixels = CodeSymbols.Render(payload, format);
        var image = new Bitmap(pixels.Width, pixels.Height, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        var bounds = new Rectangle(0, 0, image.Width, image.Height);
        var data = image.LockBits(bounds, System.Drawing.Imaging.ImageLockMode.WriteOnly, image.PixelFormat);
        try { System.Runtime.InteropServices.Marshal.Copy(pixels.Pixels, 0, data.Scan0, pixels.Pixels.Length); }
        finally { image.UnlockBits(data); }
        return image;
    }
}
