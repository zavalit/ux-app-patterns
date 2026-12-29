#!/bin/sh
# Runs once, after the installation and before Apache starts, so an application is never reachable half set up.
set -eu

occ() { php /var/www/html/occ "$@"; }

# The model states the English interface.
occ config:system:set default_language --value=en
occ config:system:set default_locale --value=en_US

# Every account starts without files.
occ config:system:set skeletondirectory --value=''
occ config:system:set templatedirectory --value=''

# The other application has a private address here, which Nextcloud refuses to call by default.
occ config:system:set allow_local_remote_servers --value=true --type=boolean

# Passwords are not looked up at haveibeenpwned.com.
occ config:app:set password_policy enforceHaveIBeenPwned --value=0

OC_PASS="$ACCOUNT_PASSWORD" occ user:add --password-from-env --display-name="$ACCOUNT_NAME" "$ACCOUNT_USER"
occ user:setting "$ACCOUNT_USER" core lang en

# The first-run wizard would cover the page. It counts as shown for the version it was closed in.
version=$(php -r 'require "/var/www/html/version.php"; echo implode(".", array_slice($OC_Version, 0, 3));')
occ user:setting "$ACCOUNT_USER" firstrunwizard show "$version"
