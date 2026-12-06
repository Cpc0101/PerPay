import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectComposeContract, replaceComposeImage } from "./compose-contract.mjs";
import { releasePolicy } from "./release-policy.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

export function renderReleaseCompose(source, version, imageRepository = "ghcr.io/mashiro0619/perpay") {
  if (!/^ghcr\.io\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(imageRepository)) {
    throw new Error("release image repository must be a GHCR owner/name");
  }
  const policy = releasePolicy(version);
  const expectedImage = "ghcr.io/mashiro0619/perpay:latest";
  if (inspectComposeContract(source).image !== expectedImage) {
    throw new Error("root Compose x-perpay-image must use the latest channel");
  }
  return "# " + (policy.prerelease ? "预发布版本" : "正式版本") + "：固定镜像版本；升级时修改 x-perpay-image，再拉取并重启。\n" +
    replaceComposeImage(source, imageRepository + ":" + policy.composeImageTag);
}

if (import.meta.main) {
  const outputArgument = process.argv[2];
  if (outputArgument === undefined || outputArgument.length === 0) throw new Error("release Compose output path is required");
  const source = readFileSync(resolve(root, "docker-compose.yml"), "utf8");
  const version = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
  const rendered = renderReleaseCompose(source, version, process.env.IMAGE_NAME);
  const output = resolve(root, outputArgument);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, rendered, "utf8");
}
