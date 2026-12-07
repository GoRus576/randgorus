# Closed test contour configuration

This branch captures the current test source, not a production release. The service remains owner/moderator gated. Keep the existing staging installation unchanged until review.

Configure locally (never commit actual values): MAX_TOKEN (bot credential), ADMIN_ID (positive MAX owner ID), RG_TEST_CHANNEL_ID (verified test channel ID), RG_BOT_NAME (bot username), RG_DB_PATH (isolated database), RG_PORT (loopback web port), RG_PRIZE_IMAGE_DIR, RG_PRIZE_DRAFT_DIR, RG_LEGAL_DIR, RG_BACKUP_STATUS_FILE, NODE_EXTRA_CA_CERTS (if required).

Bot and web process must share the same isolated database and image directory. Do not start a second polling bot with the same credential. The web service binds to loopback. Missing bot configuration fails startup. Never use public-channel IDs as the test publication target.

This synchronization excludes runtime data, credentials, actual systemd environment values, server backups, and node_modules. Existing test scripts from main are retained and require regression testing against the new configuration and schema. Payment collection, production deployment, and real giveaway testing remain out of scope. See issue #22.
