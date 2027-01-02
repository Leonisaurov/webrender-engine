#pragma once
#include <gtk/gtk.h>
#include <stdint.h>
typedef struct MediaHost MediaHost;
/* Diagnostic-only owner, not a MediaElement binding. Parent owns the overlay.
 * A single authenticated finite clip per browser session. No URL or guest API. */
MediaHost *media_host_open(GtkOverlay *parent);
void media_host_pause(MediaHost *host);
void media_host_destroy(MediaHost **host);

/* Worker-owned finite media instance, no GTK widget. For actual MediaBackend. */
MediaHost *media_owner_open(gboolean audio_only);
MediaHost *media_owner_open_bytes(gboolean audio_only,const uint8_t *bytes,size_t size);
char *media_owner_command(MediaHost *host,const char *action,int64_t target);
cairo_surface_t *media_owner_frame(MediaHost *host);
gboolean media_owner_playing(MediaHost *host);

gboolean media_manifest_authenticated(const uint8_t*bytes,size_t size);
MediaHost*media_feed_open(const uint8_t*bytes,size_t size,gboolean progressive,gboolean audio_only);
void media_feed_append(MediaHost*host,const uint8_t*bytes,size_t size,gboolean final);
