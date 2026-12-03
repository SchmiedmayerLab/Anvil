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

## Deployment

The [npm workflow](../.github/workflows/deployment.yml) publishes the public packages with Trusted Publishing after a GitHub release is published from a signed tag.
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
Files under `assets/` have hashed names and are cached for a year; `index.html` is always revalidated.
Serve the bucket with S3 static website hosting or through CloudFront, with `index.html` as the default root object.

### Releases

Packages use one bare semantic version such as `0.1.0`; prerelease versions such as `0.2.0-beta.1` use the npm `next` tag.
For the first release, verify the signed tag with `git verify-tag` and confirm that GitHub verifies the same tag on the approved release commit.
Run the package preparation workflow on that commit and enter the release version, for example `0.1.0`.
Download the artifact, check its hashes with `shasum -a 256 -c SHA256SUMS`, inspect both archives, and verify their installation in a separate project.
Stage the archives in an interactive npm session and approve them with two-factor authentication, core first and React second.
The [npm staged publishing documentation](https://docs.npmjs.com/staged-publishing/) describes the staging and approval commands.

After package creation, configure `deployment.yml` as the trusted publisher for both packages before the next approved release:

```bash
npm login
npm run configure:trusted-publishing -- --packages '*'
```
