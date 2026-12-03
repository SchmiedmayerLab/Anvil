<!--

This source file is part of the Anvil open-source project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)

SPDX-License-Identifier: MIT

-->

# Anvil Development

Run these commands from the repository root.

| Command                 | Purpose                                                   |
| ----------------------- | --------------------------------------------------------- |
| `npm run build`         | Build the app into `packages/anvil/dist`                  |
| `npm run preview`       | Serve the app build locally                               |
| `npm test`              | Run the repository script tests and the workspace tests   |
| `npm run test:coverage` | Run the workspace tests with coverage                     |
| `npm run typecheck`     | Type-check every workspace                                |
| `npm run lint:ci`       | Lint every workspace with no warnings allowed             |
| `npm run analyze`       | Check dead files, dependencies, exports and import cycles |
| `npm run validate`      | Run the complete validation suite used before review      |

ESLint and Prettier use the shared [`@schmiedmayerlab/grove-configurations`](https://github.com/SchmiedmayerLab/grove-ts/tree/main/packages/configurations).
To run only the core tests, use `npm test --workspace anvil-core`.

## Deployment

Publishing a stable GitHub release from a verified signed tag on `main` deploys the app to GitHub Pages after the release commit passes CI.
Use a bare semantic version without build metadata and mark the GitHub release as a prerelease exactly when the version has a prerelease suffix.
Pull requests and `main` only build and check the app.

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
