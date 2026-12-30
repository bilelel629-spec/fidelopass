using ZXing;
using ZXing.Common;
using ZXing.Rendering;

namespace Fidelopass.Connect;

public static class CodeSymbols
{
    public static PixelData Render(string payload, string format)
    {
        var barcode = format switch
        {
            "Code 128" => BarcodeFormat.CODE_128,
            "PDF417" => BarcodeFormat.PDF_417,
            "Aztec" => BarcodeFormat.AZTEC,
            "QR Code" => BarcodeFormat.QR_CODE,
            _ => throw new ArgumentOutOfRangeException(nameof(format)),
        };
        bool linear = barcode == BarcodeFormat.CODE_128;
        return new BarcodeWriterPixelData
        {
            Format = barcode,
            Options = new EncodingOptions
            {
                Width = linear ? 420 : barcode == BarcodeFormat.PDF_417 ? 300 : 180,
                Height = linear ? 90 : 180,
                Margin = linear ? 30 : 8,
                PureBarcode = true,
            },
        }.Write(payload);
    }
}
