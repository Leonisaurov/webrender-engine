#pragma once
#include <gtk/gtk.h>
typedef struct MediaHost MediaHost;
/* Diagnostic-only owner, not a MediaElement binding. Parent owns the overlay.
 * A single authenticated finite clip per browser session. No URL or guest API. */
MediaHost *media_host_open(GtkOverlay *parent);
void media_host_pause(MediaHost *host);
void media_host_destroy(MediaHost **host);
