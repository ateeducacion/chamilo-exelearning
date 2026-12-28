# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]
### Changed
- Packages that nest more than 20 folders, or whose `content.xml` is not plain UTF-8, declares anything inside its DOCTYPE
  or is too large to parse, are now rejected.
- Packages with a `web.config`, or with a script under a name such as `shell.php.` or `shell.php82`, are now rejected.
- Packages with two entries of the same name are now rejected. A second small `content.xml` hid the size of the first one.

### Fixed
- Packages that eXeLearning took more than two seconds to export are no longer refused as damaged.
- The viewer requests audio and video only for the page that uses them, and a missing secondary file no longer
  prevents the whole package from opening. A notice says when some media could not be loaded.
- The package's own download button downloads the original `.elpx` for users who can edit it and explains the
  restriction to everyone else.
- A video that an activity plays itself, such as a game question or an interactive video, appears inside the
  activity and stays there in the game's own fullscreen.

## [4.0.6]

First release, bundling eXeLearning editor v4.0.6. Plugin releases follow the bundled editor version, as in the
other eXeLearning integrations.

### Added
- Course tool "eXeLearning" for Chamilo 3: list, upload, rename, show/hide, delete and download packages.
- Validation of eXeLearning v4 packages before anything is stored (ZIP integrity, unsafe paths, symlinks,
  executable names, entry count, size and compression-ratio limits); legacy `.elp` files are rejected with a clear message.
- Storage in Chamilo's private plugins filesystem (local or remote) and a content endpoint with per-file headers.
- Viewer with fullscreen, served only through the content endpoint with a short-lived per-user token.
- Embedded eXeLearning editor (create, edit, atomic save with conflict detection, unsaved-changes prompt);
  can be disabled for player-only installs.
- Cleanup on course and session deletion; packages survive the hard deletion of their creator.
- English and Spanish translations.
