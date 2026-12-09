# App icon

icon.svg is the source of the app icon. The brand module (app/core/brand.py)
serves every icon size, the favicon and /icon.svg from static/icon.png, so
after changing icon.svg render it again:

    rsvg-convert -w 512 -h 512 misc/icon/icon.svg -o static/icon.png
