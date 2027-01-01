#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/../../.." && pwd)"
mac="$root/apps/connect/Mac"
output="${1:?Indiquez le dossier de sortie du paquet macOS.}"
dotnet_bin="${FIDELOPASS_DOTNET:-dotnet}"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
# Signature publique : FIDELOPASS_SIGN_ID="Developer ID Application: …" et FIDELOPASS_NOTARY_PROFILE=<profil notarytool>.
# Sans elles, le paquet porte une signature locale et macOS bloque sa première ouverture.
identity="${FIDELOPASS_SIGN_ID:--}"
notary="${FIDELOPASS_NOTARY_PROFILE:-}"
sign=(codesign --force --options runtime --sign "$identity")
[[ "$identity" == - ]] || sign+=(--timestamp)
# DebugType=none : aucun chemin de la machine de construction dans le fichier public.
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
        -p:EnableCompressionInSingleFile=false -p:DebugType=none \
        --artifacts-path "$scratch/artifacts" -o "$scratch/worker-$arch" --nologo
    cp "$scratch/worker-$arch/ConnectScanner" "$app/Contents/MacOS/ConnectScanner-$arch"
    "${sign[@]}" --entitlements "$mac/engine.entitlements" "$app/Contents/MacOS/ConnectScanner-$arch"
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

"${sign[@]}" "$app"
codesign --verify --deep --strict "$app"
# L'image disque compresse mieux que .NET : les moteurs y entrent non compressés.
mkdir "$scratch/dmg"
mv "$app" "$scratch/dmg/"
ln -s /Applications "$scratch/dmg/Applications"
hdiutil create -quiet -volname "Fidelopass Connect" -srcfolder "$scratch/dmg" -fs HFS+ -format ULMO "$scratch/Fidelopass-Connect-Mac.dmg"
if [[ "$identity" != - ]]; then
    codesign --force --timestamp --sign "$identity" "$scratch/Fidelopass-Connect-Mac.dmg"
fi
if [[ -n "$notary" ]]; then
    xcrun notarytool submit "$scratch/Fidelopass-Connect-Mac.dmg" --keychain-profile "$notary" --wait
    xcrun stapler staple "$scratch/Fidelopass-Connect-Mac.dmg"
fi
mv "$scratch/Fidelopass-Connect-Mac.dmg" "$output/"
