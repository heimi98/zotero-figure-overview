import { defineConfig } from "zotero-plugin-scaffold";
import { cp, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import pkg from "./package.json";

export default defineConfig({
  source: ["src", "addon"],
  dist: ".scaffold/build",
  name: pkg.config.addonName,
  xpiName: pkg.config.addonRef,
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  updateURL:
    "https://github.com/heimi98/zotero-figure-overview/releases/download/release/update.json",
  xpiDownloadLink:
    "https://github.com/heimi98/zotero-figure-overview/releases/download/v{{version}}/{{xpiName}}.xpi",

  build: {
    assets: ["addon/**/*.*"],
    hooks: {
      async "build:copyAssets"({ dist }) {
        const output = `${dist}/addon/content/katex`;
        await mkdir(output, { recursive: true });
        const css = await readFile(
          "node_modules/katex/dist/katex.min.css",
          "utf8",
        );
        const katex = css.replace(
          /,url\([^)]*\.(?:woff|ttf)\) format\([^)]*\)/g,
          "",
        );
        await writeFile(`${output}/katex.min.css`, katex);
        await cp("node_modules/katex/dist/fonts", `${output}/fonts`, {
          recursive: true,
          filter: (path) => !/\.(ttf|woff)$/.test(path),
        });
        // Reader documents use a resource:// origin. Bundle the local assets
        // into their stylesheet so no cross-origin stylesheet or font is needed.
        const content = `${dist}/addon/content`;
        const sidebar = await readFile(`${content}/reader-sidebar.css`, "utf8");
        const preview = await readFile(`${content}/preview.css`, "utf8");
        const icon = await readFile(
          `${content}/icons/figure-overview.svg`,
          "base64",
        );
        let fonts = katex;
        for (const [, path] of katex.matchAll(
          /url\((fonts\/[^)]+\.woff2)\)/g,
        )) {
          const data = await readFile(`${output}/${path}`, "base64");
          fonts = fonts.replace(path, `data:font/woff2;base64,${data}`);
        }
        await writeFile(
          `${content}/reader-sidebar.css`,
          sidebar
            .replace(
              'url("icons/figure-overview.svg")',
              `url("data:image/svg+xml;base64,${icon}")`,
            )
            .replace('@import url("preview.css");', preview)
            .replace('@import url("katex/katex.min.css");', fonts),
        );
        for (const dependency of ["katex", "markdown-it", "pinyin-pro"]) {
          await copyFile(
            `node_modules/${dependency}/LICENSE`,
            `${output}/${dependency}-LICENSE`,
          );
        }
      },
    },
    define: {
      ...pkg.config,
      author: pkg.author,
      description: pkg.description,
      homepage: pkg.homepage,
      buildVersion: pkg.version,
      buildTime: "{{buildTime}}",
    },
    prefs: {
      prefix: pkg.config.prefsPrefix,
    },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        define: {
          __env__: `"${process.env.NODE_ENV}"`,
        },
        bundle: true,
        target: "firefox115",
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}.js`,
      },
    ],
  },

  test: {
    waitForPlugin: `() => Zotero.${pkg.config.addonInstance}.data.initialized`,
  },
});
