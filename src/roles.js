'use strict';

const hasManagementAccess = role => role === 'owner' || role === 'admin';

module.exports = {hasManagementAccess};
