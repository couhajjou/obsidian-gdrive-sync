import syncScript from "raw:../bin/obsidian-gdrive-sync";
import watchScript from "raw:../bin/obsidian-gdrive-watch";
import filterExample from "raw:../filter.txt.example";
import linuxSyncService from "raw:../templates/linux/obsidian-gdrive-sync.service";
import linuxWatchService from "raw:../templates/linux/obsidian-gdrive-sync-watch.service";
import macosWatchPlist from "raw:../templates/macos/com.obsidian-gdrive-sync.watch.plist";

export const EMBEDDED_ASSETS = {
  syncScript,
  watchScript,
  filterExample,
  linuxSyncService,
  linuxWatchService,
  macosWatchPlist,
};
