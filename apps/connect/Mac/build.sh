#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/../../.." && pwd)"
mac="$root/apps/connect/Mac"
output="${1:?Indiquez le dossier de sortie du paquet macOS.}"
dotnet_bin="${FIDELOPASS_DOTNET:-dotnet}"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
# FIDELOPASS_ARCHS="arm64" accélère une construction d'essai.
read -ra archs <<< "${FIDELOPASS_ARCHS:-arm64 x64}"

app="$scratch/Fidelopass Connect.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$output"
cp "$mac/Info.plist" "$app/Contents/Info.plist"

for arch in "${archs[@]}"; do
    swift_arch="$arch"
    [[ "$arch" != x64 ]] || swift_arch=x86_64
    swiftc -swift-version 5 -O -target "$swift_arch-apple-macosx14.0" "$mac/main.swift" -o "$scratch/ui-$arch"
    "$dotnet_bin" publish "$mac/Mac.csproj" -c Release -r "osx-$arch" --self-contained true \
        -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true \
        -p:EnableCompressionInSingleFile=true -o "$scratch/worker-$arch" --nologo
    cp "$scratch/worker-$arch/ConnectScanner" "$app/Contents/MacOS/ConnectScanner-$arch"
    codesign --force --sign - "$app/Contents/MacOS/ConnectScanner-$arch"
done
lipo -create "${archs[@]/#/$scratch/ui-}" -output "$app/Contents/MacOS/FidelopassConnect"

cd "$root"
./node_modules/.bin/tsx -e '
import { GET } from "./src/pages/code/connect-commands.pdf.ts";
import { writeFileSync } from "node:fs";
async function main() {
    const response = await GET({} as never);
    writeFileSync(process.argv[1], Buffer.from(await response.arrayBuffer()));
}
main();
' "$app/Contents/Resources/commandes-fidelopass-connect.pdf"

codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
ditto -c -k --keepParent "$app" "$scratch/Fidelopass-Connect-macOS.zip"
mv "$scratch/Fidelopass-Connect-macOS.zip" "$output/"
