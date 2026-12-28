# Releasing

Merging a new version to `main` publishes the extension to the VS Code Marketplace from GitHub Actions ([`release.yml`](../.github/workflows/release.yml)). It can also publish to [Open VSX](https://open-vsx.org), which VSCodium and similar editors install from, once you [switch that on](#open-vsx-setup).

There is no token to generate or store. The workflow uses Marketplace [Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension): GitHub proves which repository and workflow is running, and the Marketplace hands back a credential that expires after 15 minutes.

## Marketplace setup

Do this once, before the first automated release.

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

## Open VSX setup

This is optional, and the Marketplace release works without it. Until the last step, the workflow skips its `open-vsx` job.

Open VSX has its own [Trusted Publishing](https://github.com/eclipse-openvsx/openvsx/wiki/Trusted-Publishing), so the workflow needs no token there either. It only accepts a namespace owner, and an extension that is already listed, so the first version is uploaded by hand.

### 1. Create the account and namespace

1. [Register an Eclipse account](https://accounts.eclipse.org/user/register) and enter `smithjw` as the **GitHub Username**.
2. Sign in to [open-vsx.org](https://open-vsx.org) with GitHub. On the [profile page](https://open-vsx.org/user-settings/profile), select **Log in with Eclipse**, then read and accept the Publisher Agreement.
3. On the [namespaces page](https://open-vsx.org/user-settings/namespaces), create `smithjw`. It must match `publisher` in `package.json` exactly, including case.

### 2. Claim the namespace

Creating a namespace only makes you a contributor. To become its owner, open a [namespace claim](https://github.com/EclipseFdn/open-vsx.org/issues/new?template=claim-namespace-ownership.yml) and choose **Option 1** (a Marketplace publisher whose extension repository you own). The Eclipse Foundation reviews claims by hand, so start this early.

### 3. Upload the first version

Download the `.vsix` from the latest [GitHub release](https://github.com/smithjw/shell-heredoc/releases), then upload it from your [Open VSX extensions page](https://open-vsx.org/user-settings/extensions). Releases up to `v0.3.1` have no `.vsix` attached, so use a later one.

If the page won't take the file, create a [token](https://open-vsx.org/user-settings/tokens), run `pnpm exec ovsx publish <file>.vsix`, paste the token when asked, then delete the token.

### 4. Trust the workflow

1. In [**Settings → Environments**](https://github.com/smithjw/shell-heredoc/settings/environments), create `open-vsx` with the same `main` branch rule as `marketplace`. Don't add any secrets. To approve each Open VSX publish yourself, also add yourself under **Required reviewers**.
2. Once you own the namespace, open [**Trusted Publishers**](https://open-vsx.org/user-settings/trusted-publishers) on Open VSX, pick `smithjw` and register:

   | Field                     | Value           |
   | ------------------------- | --------------- |
   | Extension                 | `shell-heredoc` |
   | Provider                  | GitHub Actions  |
   | Organization or User name | `smithjw`       |
   | Repository name           | `shell-heredoc` |
   | Workflow filename         | `release.yml`   |
   | Environment name          | `open-vsx`      |

3. In [**Settings → Secrets and variables → Actions → Variables**](https://github.com/smithjw/shell-heredoc/settings/variables/actions), add a repository variable `OPEN_VSX_ENABLED` with the value `true`.

The next release publishes to both. To pause Open VSX, delete the variable.

## Making a release

1. In a pull request, bump `version` in `package.json` and add a matching `## [x.y.z]` section to `CHANGELOG.md`. CI fails without the section.
2. Merge it. The workflow tests and packages the extension, publishes it to the Marketplace, then creates the `vx.y.z` tag and GitHub release. If Open VSX is switched on, it publishes there after the Marketplace.

Don't create the tag by hand: an existing tag means "already released", so the workflow would skip that version.

## If a release fails

Fix the cause, then use **Re-run failed jobs** on the workflow run. A version that already reached a registry is skipped, so re-running is safe.

- **Only `open-vsx` failed:** the Marketplace and GitHub releases are unaffected. Compare the trusted publisher fields above with the workflow, and check that you still own the namespace. If the message says the version "currently isn't active", Open VSX already has that version but hasn't made it visible yet.
- **The Marketplace publish step is refused:** compare every policy field above with the workflow, and check that the environment allows `main`.
- **"No supported OIDC provider was detected":** the command ran outside GitHub Actions. Trusted Publishing only works there.

## Publishing by hand

If GitHub Actions is unavailable, run `pnpm run package` and upload the `.vsix` through the [publisher page](https://marketplace.visualstudio.com/manage), and from your [Open VSX extensions page](https://open-vsx.org/user-settings/extensions) if it is listed there. This needs no token.

`pnpm run publish` still accepts a personal access token, but only for now. Marketplace tokens have to cover all accessible Azure DevOps organizations, and Microsoft [retires that kind of token on January 27, 2027](https://devblogs.microsoft.com/devops/retirement-of-global-personal-access-tokens-in-azure-devops/). To create one before then:

1. Open [Azure DevOps](https://dev.azure.com), then **User settings → Personal access tokens → New Token**.
2. Set **Organization** to **All accessible organizations**.
3. Under **Scopes**, choose **Custom defined**, select **Show all scopes**, and tick **Marketplace → Manage**.
4. Create the token, then run `pnpm exec vsce login smithjw` and paste it in.
