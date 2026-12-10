# Settings for dmgbuild (pip install dmgbuild), used by build.sh --dmg: the install window with its picture behind
# the two icons. Positions match the tiles drawn in dmg-background.html.
app = defines["app"]
files = [app]
symlinks = {"Applications": "/Applications"}
volume_name = "Daybreak"
format = "UDZO"
background = defines["background"]
window_rect = ((240, 180), (680, 440 + 28))  # the picture, plus the window's title bar
default_view = "icon-view"
show_status_bar = show_tab_view = show_toolbar = show_pathbar = show_sidebar = False
include_icon_view_settings = True
arrange_by = None
icon_size = 112
text_size = 12
icon_locations = {"Daybreak.app": (180, 200), "Applications": (500, 200)}
