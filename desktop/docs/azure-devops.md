# Azure DevOps Services

Cerberus discovers Azure Repos projects alongside GitHub projects. In
**Identities → Add identity → Connect Azure DevOps**:

1. Paste your Azure DevOps page URL, or enter the organization name. In
   `https://dev.azure.com/contoso/my-project`, the organization is `contoso`.
2. Select **Open token settings**, then **New Token**. Select the same
   organization and enable **Project and Team (Read)** and **Code (Read)**.
   Add **Build (Read)** for pipelines. Choose **Code (Read, write & manage)**
   if you need to create Azure repositories.
3. Select **Create** in Azure DevOps and copy the token value shown in the
   confirmation. Paste it into Cerberus and select **Connect**.

The token is saved in the system credential store. Git commits use your Git
author configuration for new Azure identities. Reconnecting an existing
identity takes only a new token.
[Microsoft's token instructions](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate)

Select **Azure DevOps** in **New project**, choose the identity and Azure project,
and enter a repository name. Cerberus generates the URL and can create an empty
remote. The Azure project's visibility governs its repositories. Existing remotes
can also be cloned from the Projects list or linked to an existing checkout.
HTTPS and Azure SSH addresses identify the same project in Cerberus.
Git fetches and pushes in local tools use the checkout's Git credential or SSH
configuration. The catalog token is passed to the explicit HTTPS clone process
and is never written to the checkout.

The existing **On push**, **On pull request**, **When CI passes**, and **When CI
fails** triggers work with Azure repositories assigned to an identity in the same
organization. Pull request polling reports openings and closures. CI polling
uses completed branch builds started by Azure's individual or batched CI and
reports the build's source commit. Manual, scheduled, PR validation, and canceled
builds are excluded. Automations can use the existing CI URL, result, branch and
SHA variables. CI repair agents need read access to the build logs through their local Azure DevOps tooling. Use the provider-neutral CI fix and Review templates for rules that cover both hosts.

Azure DevOps Server, Microsoft Entra sign-in, and Azure Boards work items are
outside this integration. Copilot accounts and the GitHub Issues feedback
backend continue to use GitHub. A project hosted in Azure Repos can still use a
separate GitHub feedback repository.

## Command line

Run the desktop binary with the application data directory, and pass one JSON
request on standard input. The app window does not need to be open.

```sh
printf '%s\n' '{"action":"catalog"}' | gitcerberus --cerberus-azure "$APP_DATA_DIR"
```

| Action | Additional fields |
| --- | --- |
| `catalog` | |
| `projects` | `identityId` |
| `connect` | `organization`, `token`, optional existing `identityId` |
| `disconnect` | `identityId` |
| `clone` | `identityId`, Azure Repos `remote` URL, local `parent` directory |
| `create` | `update` with project fields `displayName`, `localPath`, `canonicalRemote`, `hostType: "azure"`, `identityId`, `tags`, optional `defaultBranch`, and `azureCreate: true` to create the remote |
| `runs`, `events` | Cerberus project `repositoryId` |

When connecting, supply the token through a secret source on stdin. Avoid
putting it in shell history or leaving request files on disk.
