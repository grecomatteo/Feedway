# shellcheck shell=bash
# The provenance of a release image (D-38): update.sh installs an image only if GitHub's
# attestation says the release workflow of this repository built it, on `main`, from the very
# commit of the tag being installed. The tags of release-please are not signed: tying the tag's
# commit to the attested run is what makes the compose files of the tag and the image one thing.
# Sourced by update.sh and by the release workflow, which checks every image it publishes.

# cosign runs from its own image, pinned by digest: nothing to install on the VPS.
COSIGN_IMAGE='ghcr.io/sigstore/cosign/cosign:v3.1.4@sha256:0f06154836d2de34f887a5c273506d52ca43edaa1d9e53e6510fa78a48f69c2d'
# the first release published with an attestation: older ones (a rollback) are not checked
FIRST_ATTESTED_RELEASE='v0.17.0'
RELEASE_IDENTITY_REGEXP='^https://github\.com/(?i:grecomatteo/feedway)/\.github/workflows/release\.yml@refs/heads/main$'
GITHUB_ACTIONS_ISSUER='https://token.actions.githubusercontent.com'

# release_is_attested TAG: true from the first attested release on
release_is_attested() {
  [ "$1" = "$FIRST_ATTESTED_RELEASE" ] ||
    [ "$(printf '%s\n%s\n' "$1" "$FIRST_ATTESTED_RELEASE" | sort -V | head -n 1)" = "$FIRST_ATTESTED_RELEASE" ]
}

# image_digest REF: the digest the registry gives for REF (the list of amd64 and arm64), or nothing
image_digest() {
  docker buildx imagetools inspect "$1" --format '{{json .Manifest}}' 2>/dev/null |
    grep -oE '"digest":"sha256:[0-9a-f]{64}"' | head -n 1 | cut -d'"' -f4
}

# verify_image_provenance IMAGE DIGEST COMMIT [IDENTITY]: the attestation of IMAGE@DIGEST was
# signed by the release workflow (IDENTITY exactly, or the one on main) running on COMMIT.
# cosign's own messages go to stderr; the attested statement is not printed.
verify_image_provenance() {
  local identity=(--certificate-identity-regexp "$RELEASE_IDENTITY_REGEXP")
  [ -z "${4:-}" ] || identity=(--certificate-identity "$4")
  docker run --rm "$COSIGN_IMAGE" verify-attestation \
    --type slsaprovenance1 \
    --certificate-oidc-issuer "$GITHUB_ACTIONS_ISSUER" \
    "${identity[@]}" \
    --certificate-github-workflow-sha "$3" \
    "$1@$2" >/dev/null
}

# pulled_digest_is REF IMAGE@DIGEST: the local image REF came from that digest
pulled_digest_is() {
  docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$1" 2>/dev/null |
    grep -qxF "$2"
}
