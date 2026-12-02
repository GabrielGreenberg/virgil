import type { MetadataRoute } from "next";
import { publicAssetUrl } from "@/lib/public-asset-url";
import { DEFAULT_CANVAS_COLOR, DEFAULT_THEME_COLOR } from "@/lib/theme-color";

// Manifest URLs (id, start_url, scope, icons) all have to be prefixed with the
// deploy prefix, otherwise installing the PWA scopes the wrong directory.
// Through the ONE door (task 365) rather than a local copy of the prefix —
// `publicAssetUrl("/")` is the scope form and answers "/" or "/virgil/".
const appRoot = publicAssetUrl("/");

// Required under `output: 'export'` — without this Next refuses to
// pre-render the manifest route at build time.
export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    // Stable identity, decoupled from start_url. Required for Chrome's
    // persisted FSA permissions to associate grants with the installed
    // app across deploy URL / basePath changes.
    id: appRoot,
    name: "Virgil",
    short_name: "Virgil",
    description: "WYSIWYG LaTeX editor",
    start_url: appRoot,
    scope: appRoot,
    display: "standalone",
    display_override: ["window-controls-overlay"],
    // Each OS-level launch (clicking the dock icon, opening from a
    // launcher) creates a fresh window instead of focusing the
    // existing one. In-app "New Window" uses window.open separately.
    launch_handler: { client_mode: "navigate-new" },
    // Register the installed app for .tex files: this is what lists Virgil
    // under Finder's "Open With" and lets its Dock icon take a dropped
    // .tex. Chrome delivers the file to `window.launchQueue`, consumed in
    // `@/lib/os-file-open` (the paper then opens through `useFiles`).
    file_handlers: [
      {
        action: appRoot,
        accept: {
          "application/x-tex": [".tex"],
          "text/x-tex": [".tex"],
        },
      },
    ],
    // The shipped page canvas (task 1417), same derivation as theme_color.
    background_color: DEFAULT_CANVAS_COLOR,
    // The shipped top-bar colour (task 1274). The manifest is static and shared
    // by every user, so it carries the DEFAULT; a customised colour reaches the
    // chrome through the theme-color meta (bootstrap replay + runtime writer).
    theme_color: DEFAULT_THEME_COLOR,
    icons: [
      {
        src: publicAssetUrl("/icon-192x192.png?v=7"),
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: publicAssetUrl("/icon-512x512.png?v=7"),
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
