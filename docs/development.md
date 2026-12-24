<!--

This source file is part of the Anvil open-source project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)

SPDX-License-Identifier: MIT

-->

# Anvil Development

Run these commands from the repository root.

| Command                 | Purpose                                                        |
| ----------------------- | -------------------------------------------------------------- |
| `npm run build`         | Build both libraries and the app into their `dist` directories |
| `npm run preview`       | Serve the app build locally                                    |
| `npm test`              | Run the repository script tests and the workspace tests        |
| `npm run test:coverage` | Run the workspace tests with coverage                          |
| `npm run typecheck`     | Type-check every workspace                                     |
| `npm run lint:ci`       | Lint every workspace with no warnings allowed                  |
| `npm run analyze`       | Check dead files, dependencies, exports and import cycles      |
| `npm run validate`      | Run the complete validation suite used before review           |

ESLint and Prettier use the shared [`@schmiedmayerlab/grove-configurations`](https://github.com/SchmiedmayerLab/grove-ts/tree/main/packages/configurations).
To run only the core tests, use `npm test --workspace @schmiedmayerlab/anvil-core`.

## Guide Cases

The core tests read the enableWhen comparison and validator cases of the Grove FHIR guide from the release that [`grove-fhir.json`](../packages/anvil-core/test/guide/grove-fhir.json) pins by tag, revision and SHA-256 digest.
The [test setup](../packages/anvil-core/test/guide/setup.ts) downloads the release archive once into `packages/anvil-core/node_modules/.cache/grove-fhir` and checks its digest.
For an offline run, set `ANVIL_GROVE_FHIR` to the downloaded archive, to the unpacked release archive, or to a grove-fhir checkout without changes at the pinned revision.
To move to another guide release, update the tag, revision, archive name and digest in the pin file.
To pin a pushed commit that has no release, leave out the tag and the archive name: the setup then downloads GitHub's source archive of the revision, checks its digest, and checks that the archive names the revision.

## Screenshots

The README screenshots in [`docs/images`](images) come from the running app.
Capture them again on macOS after a visible change:

```bash
npx playwright install chromium
npm run screenshots
```

The [capture test](../packages/anvil/e2e/documentation.capture.ts) starts the app, imports a FHIR Bundle with the synthetic [sleep and wellbeing questionnaire](../packages/anvil/e2e/sleep-check-in.json), and captures each view in Chromium at 1440 × 960 CSS pixels in the light and dark appearance.
[`scripts/frame-screenshot.swift`](../scripts/frame-screenshot.swift) draws a Safari-style window with an `anvil` address and the view's title around each capture, on a transparent background.
It uses AppKit, so the test refuses to run on other systems or in other browsers.
The test checks that every framed image is 1584 × 1190 pixels and that the page logs no errors, and only then replaces the files in `docs/images`.
Files are named `name.png` and `name~dark.png`, and the README selects the matching appearance.
Raw captures stay in the ignored `packages/anvil/test-results` directory.
Review every image for the expected view and content before committing it.

## Deployment

The [npm workflow](../.github/workflows/deployment.yml) publishes the public packages with Trusted Publishing after a GitHub release is published from a signed tag.
Running it manually with a version performs a dry run that plans, versions, builds, and verifies the packages without publishing them.
The [Pages workflow](../.github/workflows/deploy-pages.yml) deploys the standalone app after the commit of a stable, signed GitHub release passes CI.
Pull requests and `main` only build and check the app.
The manual [package preparation workflow](../.github/workflows/prepare-packages.yml) validates the selected commit and saves both versioned npm archives with SHA-256 checksums.

The app build is a static site in `packages/anvil/dist`.
Asset URLs are relative and the app has no client-side routes, so the same build works at a domain root or under any sub-path, without rewrites or server configuration.

To host it in S3 instead, run:

```bash
scripts/deploy-s3.sh <bucket> [prefix]
```

The script builds the app and syncs it to `s3://<bucket>/<prefix>/` with the AWS CLI and your usual AWS credentials (`AWS_PROFILE` and so on).
Use a prefix dedicated to this site because uploads replace files with matching keys.
The script uploads hashed assets first and retains earlier assets for clients using a cached page.
Hashed assets are cached for a year and `index.html` is always revalidated.
Retire obsolete objects manually within the site prefix after their cache and rollback windows have passed.
Serve the bucket with S3 static website hosting or through CloudFront, with `index.html` as the default root object.

### Releases

Set `version` to a bare release version without build metadata, for example `0.1.0`, and use it for both packages and the signed tag.
Select GitHub’s prerelease flag exactly when the version has a prerelease suffix such as `-beta.1`.
Stable versions use the npm `latest` tag and prereleases use `next`.

For the first publication, verify the signed annotated tag locally with `git verify-tag "$version"` and verify the same tag object and signature on GitHub.
Resolve its commit with `sha=$(git rev-parse "refs/tags/${version}^{commit}")` and confirm it is on the current `origin/main` with `git merge-base --is-ancestor "$sha" origin/main` after fetching.
Before staging or approving either package, confirm a successful full **Build and Test** run on `main` for that exact peeled SHA, including its aggregate **CI** job.
Run the package preparation workflow on the tag with the same version as input.
Download its artifact and check that `SOURCE.txt` identifies the peeled SHA and expected version.

Reproduce the archives from a clean checkout of that SHA on Linux with the Node.js and npm versions recorded in `SOURCE.txt`.
Set `artifact` to the absolute path of the downloaded artifact and compare both sets of archives against its checksums:

```bash
(
  set -eu
  npm ci
  node scripts/set-package-version.mjs "$version"
  npm run build
  archives=$(mktemp -d)
  npm run pack:check -- "$archives"
  (cd "$archives" && shasum -a 256 -c "$artifact/SHA256SUMS")
  (cd "$artifact" && shasum -a 256 -c SHA256SUMS)
)
```

Inspect and test-install both matching tarballs in a separate project.
From the archive directory in a signed-in local npm session, stage the core tarball with `npm stage publish ./schmiedmayerlab-anvil-core-"$version".tgz --access public --tag "$dist_tag"`, using `latest` or `next` as above.
Use `npm stage view "$stage_id"` to verify the staged package name, version, and dist-tag.
Download the staged tarball with `npm stage download "$stage_id"` into a separate directory and compare its SHA-256 digest with the verified archive.
Approve the matching stage ID with `npm stage approve "$stage_id"` interactively with two-factor authentication.
Repeat for `./schmiedmayerlab-anvil-react-"$version".tgz` after core is available.

Confirm that the public registry lists both exact versions and their intended dist-tags before publishing the GitHub release.
The shared npm workflow skips each version already present, builds and checks the packages, and verifies that both versions are available.
After package creation, configure `deployment.yml` as the trusted publisher for subsequent releases from an interactive npm session:

```bash
npm run configure:trusted-publishing -- --packages '*'
```
