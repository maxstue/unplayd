import { execFile } from "node:child_process";
import { glob, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { defineNuxtModule } from "nuxt/kit";

const run = promisify(execFile);

/**
 * Uploads the source maps of a production build to PostHog error tracking. Off unless
 * `HOG_PERSONAL_API_KEY` is set, together with `HOG_PROJECT_ID` and `HOG_HOST`.
 *
 * It is part of the build because the upload also writes an ID into each browser file, and Nitro
 * records the size of these files right after the `nitro:build:public-assets` hook. Browser maps
 * are deleted before that, so they are never served. A failed upload does not fail the build.
 */
export default defineNuxtModule({
  meta: { name: "source-maps" },
  setup(_options, nuxt) {
    if (nuxt.options.dev || !process.env.HOG_PERSONAL_API_KEY) {
      return;
    }
    nuxt.options.sourcemap = { server: true, client: "hidden" };
    nuxt.hook("nitro:build:public-assets", async (nitro) => {
      const { publicDir, serverDir } = nitro.options.output;
      await upload(publicDir);
      for await (const map of glob("**/*.map", { cwd: publicDir })) {
        await rm(join(publicDir, map));
      }
      nitro.hooks.hook("compiled", () => upload(join(serverDir, "chunks")));
    });
  },
});

async function upload(directory: string) {
  const version = process.env.RAILWAY_GIT_COMMIT_SHA;
  const release = version ? ["--release-name", "unplayd-web", "--release-version", version] : [];
  try {
    await run("hog", ["error-tracking", "process", directory, ...release], {
      maxBuffer: 64 * 1024 * 1024,
      timeout: 120_000,
    });
    console.info(`Uploaded the source maps of ${directory}.`);
  } catch (error) {
    const { stderr } = error as { stderr?: string };
    console.warn(`Source maps of ${directory} were not uploaded: ${stderr?.trim() || error}`);
  }
}
