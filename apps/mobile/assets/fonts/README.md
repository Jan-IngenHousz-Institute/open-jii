# Fonts

Inter 4.1 and JetBrains Mono 2.304, both under the SIL Open Font License 1.1. The
license files are next to the fonts.

The files are static cuts from the official releases, reduced to Latin, Greek,
Cyrillic, Vietnamese and the scientific signs the app shows. React Native does not
load variable fonts reliably. Each file came from this command, with
`--layout-features=kern,mark,mkmk,ccmp,locl` for JetBrains Mono:

```sh
uvx --from fonttools==4.60.1 pyftsubset Inter-Regular.ttf \
  --unicodes="U+0000-024F,U+0259,U+02B0-02FF,U+0300-036F,U+0370-03FF,U+0400-052F,U+1E00-1EFF,U+2000-206F,U+2070-209F,U+20A0-20BF,U+2100-214F,U+2150-215F,U+2190-21FF,U+2200-22FF,U+2300-2311,U+25A0-25FF,U+2713-2717,U+FEFF,U+FFFD" \
  --layout-features=kern,mark,mkmk,ccmp,locl,calt,tnum,liga \
  --no-hinting --desubroutinize --name-IDs='*' --notdef-outline --glyph-names \
  --output-file=Inter-Regular.ttf
```

The family names come from `packages/theme/src/theme.css`. A new file also needs
an entry in `src/shared/theme/fonts.ts`.
