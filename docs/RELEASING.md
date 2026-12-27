# Releasing

Merging a new version to `main` publishes the extension to the VS Code Marketplace from GitHub Actions ([`release.yml`](../.github/workflows/release.yml)).

There is no token to generate or store. The workflow uses Marketplace [Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension): GitHub proves which repository and workflow is running, and the Marketplace hands back a credential that expires after 15 minutes.

## One-time setup

You need admin access to this repository and to the `smithjw` Marketplace publisher.

### 1. Create the GitHub environment

1. Open the repository's [**Settings → Environments**](https://github.com/smithjw/shell-heredoc/settings/environments) and select **New environment**.
2. Name it `marketplace` and select **Configure environment**.
3. Under **Deployment branches and tags**, choose **Selected branches and tags**.
4. Add a **Branch** rule for `main`.

The branch rule stops a modified workflow on another branch from publishing. Don't add any secrets.

### 2. Create the Trusted Publishing policy

1. Sign in to <https://marketplace.visualstudio.com/manage> with the Microsoft account that owns the publisher.
2. Open the `smithjw` publisher and select **Trusted Publishing**.
3. Expand **Create** and enter:

   | Field            | Value              |
   | ---------------- | ------------------ |
   | Policy name      | `Release workflow` |
   | Repository owner | `smithjw`          |
   | Repository       | `shell-heredoc`    |
   | Workflow         | `release.yml`      |
   | Environment      | `marketplace`      |

4. Select **Create**.

The values must match exactly. If the repository, workflow file or environment is renamed, update the policy too.

### 3. Revoke the old token

After the first release succeeds, revoke the old personal access token in Azure DevOps under **User settings → Personal access tokens**. Delete any `VSCE_PAT` secret or environment variable that holds it.

## Making a release

1. In a pull request, bump `version` in `package.json` and add a matching `## [x.y.z]` section to `CHANGELOG.md`. CI fails without the section.
2. Merge it. The workflow tests and packages the extension, publishes it, then creates the `vx.y.z` tag and GitHub release.

Don't create the tag by hand: an existing tag means "already released", so the workflow would skip that version.

## If a release fails

Fix the cause, then use **Re-run failed jobs** on the workflow run. A version that already reached the Marketplace is skipped, so re-running is safe.

- **The publish step is refused:** compare every policy field above with the workflow, and check that the environment allows `main`.
- **"No supported OIDC provider was detected":** the command ran outside GitHub Actions. Trusted Publishing only works there.

## Publishing by hand

If GitHub Actions is unavailable, run `pnpm run package` and upload the `.vsix` through the [publisher page](https://marketplace.visualstudio.com/manage). This needs no token.

`pnpm run publish` still accepts a personal access token, but only for now. Marketplace tokens have to cover all accessible Azure DevOps organizations, and Microsoft [retires that kind of token on January 27, 2027](https://devblogs.microsoft.com/devops/retirement-of-global-personal-access-tokens-in-azure-devops/). To create one before then:

1. Open [Azure DevOps](https://dev.azure.com), then **User settings → Personal access tokens → New Token**.
2. Set **Organization** to **All accessible organizations**.
3. Under **Scopes**, choose **Custom defined**, select **Show all scopes**, and tick **Marketplace → Manage**.
4. Create the token, then run `pnpm exec vsce login smithjw` and paste it in.
