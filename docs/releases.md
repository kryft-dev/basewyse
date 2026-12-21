# Publish a Basewyse release

Pull requests run the `ready` script against the documented development services, including the S3 test gateway and the pinned Typst binary. The image smoke test runs with Mailpit and checks that both runtime services use the restricted database role.

Publish a stable GitHub Release in `kryft-dev/basewyse` with a `vMAJOR.MINOR.PATCH` tag on a commit from `main`. The release workflow verifies the tag and commit, reruns `ready`, builds and smoke-tests Linux images on x86_64 and ARM64, then publishes those tested images to GHCR. The manifest `ghcr.io/kryft-dev/basewyse:vMAJOR.MINOR.PATCH` chooses the host's architecture. The `-amd64` and `-arm64` tags identify the individual images.

Before the first release, configure the `image-release` GitHub environment with required maintainer review and allow deployments from version tags. Restrict creation, updates and deletion of `v*` tags to release maintainers through GitHub rulesets. After setting those controls, add the environment secret `IMAGE_RELEASE_ENABLED` with value `true` in `image-release`. Keep the flag scoped to that environment. The publishing job requires it before it downloads or pushes images. Pull request checks and image smoke tests run independently of this setup.

The publish job uses the repository's `GITHUB_TOKEN` with package write access. Give the repository access to the `basewyse` package if it already exists, and set the package visibility to public for anonymous pulls. Find self-hosting, upgrade and rollback instructions in the [README](../README.md#run-it-yourself).
