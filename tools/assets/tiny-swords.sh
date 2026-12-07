#!/usr/bin/env bash
# Importe le pack Tiny Swords (Pixel Frog, version "old" sous licence CC0) dans client/public/assets/licensed/
# et écrit le manifest lu par client/src/textures.ts. Requiert curl, unzip, ImageMagick (magick).
# Usage : tools/assets/tiny-swords.sh [dossier_du_pack_dézippé]   (sans argument : téléchargement depuis itch.io)
set -euo pipefail
OUT="$(cd "$(dirname "$0")/../.." && pwd)/client/public/assets/licensed"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

if [ $# -ge 1 ]; then SRC=$1; else
  # ponytail: suit le flux "download" gratuit d'itch.io ; s'il change, télécharger le zip à la main et passer le dossier.
  PAGE=https://pixelfrog-assets.itch.io/tiny-swords; J=$TMP/cj; UPLOAD=9428013 # "TS_old version_CC0 Licensed"
  tok() { grep -oE 'name="csrf_token" value="[^"]+"' | head -1 | sed 's/.*value="//;s/"$//'; }
  T=$(curl -sfL -c $J -b $J $PAGE | tok)
  U=$(curl -sf -c $J -b $J -X POST --data-urlencode "csrf_token=$T" $PAGE/download_url | sed 's/.*"url":"//;s/".*//;s#\\/#/#g')
  T=$(curl -sfL -c $J -b $J "$U" | tok)
  Z=$(curl -sf -c $J -b $J -X POST --data-urlencode "csrf_token=$T" "$PAGE/file/$UPLOAD?source=game_download&key=" | sed 's/.*"url":"//;s/".*//;s#\\/#/#g')
  curl -sfL -o $TMP/ts.zip "$Z"
  unzip -q $TMP/ts.zip -d $TMP/pack -x '__MACOSX/*'
  SRC=$(find $TMP/pack -maxdepth 1 -type d -name 'Tiny Swords*' | head -1)
fi
[ -d "$SRC/Factions" ] || { echo "Pack introuvable dans $SRC" >&2; exit 1; }
rm -rf "$OUT"; mkdir -p "$OUT"
K="$SRC/Factions/Knights/Troops"; G="$SRC/Factions/Goblins/Troops"
M="{"

# Image fixe : clé, fichier source, géométrie de découpe, options magick en plus.
still() { magick "$2" -crop "$3" +repage "${@:4}" "$OUT/$1.png"; M+="\"$1\":\"$1.png\","; }

# Planche animée : clé, fichier, taille des cases, rangée idle, rangée course, nb de cases idle, nb de cases course.
# Les cases sont recadrées au centre (C px) : le personnage n'occupe que le milieu de chaque case.
C=112
sheet() {
  local key=$1 f=$2 F=$3 ri=$4 rr=$5 ni=$6 nr=$7 r n i=0
  for r in "$ri:$ni" "$rr:$nr"; do n=${r#*:}; r=${r%:*}
    magick "$f" -crop $((n*F))x$F+0+$((r*F)) +repage -crop ${F}x$F +repage -gravity center -crop ${C}x$C+0+0 +repage +append "$TMP/$key$i.png"; i=$((i+1)); done
  magick "$TMP/${key}0.png" "$TMP/${key}1.png" +append "$OUT/$key.png"
  M+="\"$key\":{\"file\":\"$key.png\",\"size\":$C,\"idle\":[0,$((ni-1))],\"run\":[$ni,$((ni+nr-1))]},"
}

still floor_green "$SRC/Terrain/Ground/Tilemap_Flat.png" 64x64+64+64
still floor_ember "$SRC/Terrain/Ground/Tilemap_Flat.png" 64x64+384+64 -modulate 70,80,100
still rock_green  "$SRC/Terrain/Ground/Tilemap_Elevation.png" 64x64+64+64
still rock_ember  "$SRC/Terrain/Ground/Tilemap_Elevation.png" 64x64+64+64 -modulate 60,60,10
still arrow       "$SRC/Factions/Knights/Troops/Archer/Arrow/Arrow.png" 64x64+0+0 -trim +repage
still enemy_arrow "$SRC/Factions/Goblins/Troops/TNT/Dynamite/Dynamite.png" 64x64+0+0 -trim +repage -rotate 90

sheet warrior "$K/Warrior/Blue/Warrior_Blue.png" 192 0 1 6 6
sheet archer  "$K/Archer/Blue/Archer_Blue.png"   192 0 1 6 6
sheet mage    "$K/Pawn/Purple/Pawn_Purple.png"   192 0 1 6 6   # pas de mage dans le pack
for z in green:Red ember:Yellow; do c=${z#*:}; z=${z%:*}
  sheet melee_$z   "$G/Torch/$c/Torch_$c.png"   192 0 1 7 6
  sheet ranged_$z  "$G/TNT/$c/TNT_$c.png"       192 0 1 6 6
  sheet support_$z "$G/Barrel/$c/Barrel_$c.png" 128 2 4 1 3
done

echo "${M%,}}" > "$OUT/manifest.json"
echo "Tiny Swords importé dans $OUT ($(ls "$OUT" | wc -l) fichiers)."
