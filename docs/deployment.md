# Running and deploying Anvil

Anvil builds to static HTML, JavaScript, and CSS in `packages/anvil/dist`. Any static HTTP host can serve those files. Questionnaire import, editing, validation, export, and draft storage run in the browser. There is no application server, database, API key, or server-side FHIR service to configure.

The Vite configuration uses `base: './'`, so assets resolve relative to the deployed `index.html`. The same build works at the domain root or a directory prefix. There is no client-side path router and no requirement to rewrite arbitrary URLs to `index.html`.

## Local development and production build

Use Node.js 26 and npm. Run commands from the repository root:

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. For the complete validation and production build:

```sh
npm run check
```

This runs TypeScript checking, the test suite, the core library build, and the application build. The application output is `packages/anvil/dist/`; `packages/anvil-core/dist/` is the reusable library output and is not the website deployment directory.

Preview the production application locally:

```sh
npm run preview
```

Serve the build through HTTP or HTTPS; opening `index.html` directly with a `file:` URL is not a supported launch method. The local development and preview servers are development tools, not production backend dependencies.

## GitHub Pages

The repository includes separate workflows:

- `CI` runs `npm ci` and `npm run check` for pushes and pull requests.
- `Deploy GitHub Pages` runs only when manually dispatched. It checks and builds the selected branch, uploads `packages/anvil/dist`, and deploys the resulting artifact. Pull requests and pushes do not automatically publish the site.

To enable deployment:

1. Put `.github/workflows/pages.yml` on the repository's default branch. GitHub requires that for manual workflow dispatch.
2. In the repository's **Settings → Pages**, choose **GitHub Actions** as the build and deployment source.
3. Ensure the `github-pages` environment allows the branch that will be deployed. Keep any desired environment approvals or branch restrictions in place.
4. Open **Actions → Deploy GitHub Pages → Run workflow**, select the intended branch, and run it.
5. Open the deployment URL shown by the completed `github-pages` environment.

The build job has read-only repository access. Only the deployment job receives Pages write and OpenID Connect permissions, and it deploys the already-built artifact. See GitHub's [custom Pages workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) and [manual workflow dispatch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) documentation.

## Amazon S3 or S3 with CloudFront

First configure a destination bucket for static website hosting with `index.html` as its index document, or configure a CloudFront distribution to serve the bucket's static objects. Uploading files alone does not configure website access. For CloudFront, set the default root object to `index.html` and align the origin path with the uploaded prefix, or open the explicit `PREFIX/index.html` path. See [S3 static website hosting](https://docs.aws.amazon.com/AmazonS3/latest/userguide/WebsiteHosting.html).

After installing and configuring the AWS CLI for the intended account, build the site and upload it. Replace `BUCKET` and `PREFIX` with the destination; omit `PREFIX/` for the bucket root:

```sh
npm ci
npm run check
aws s3 sync packages/anvil/dist s3://BUCKET/PREFIX/
```

The sync command uploads new or changed files and leaves other destination files intact. See the [AWS CLI sync reference](https://docs.aws.amazon.com/cli/latest/reference/s3/sync.html). Serve JavaScript and CSS with their appropriate content types, and configure `index.html` to revalidate so a cached document does not keep pointing to an old build. Versioned asset filenames can use longer caching. If an existing CloudFront cache serves an older `index.html`, invalidate that document or wait for its configured cache expiry.

## Browser-local data

Drafts belong to the browser and origin where they were edited. Moving between localhost, GitHub Pages, and S3 does not transfer them. Export Questionnaire JSON before changing hosts and import it at the destination. Static hosting serves the application files; the application does not upload questionnaire content to the host. The initial page load still requires access to the host; this version does not install an offline service worker.
