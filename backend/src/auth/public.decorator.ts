import { SetMetadata } from '@nestjs/common';
import type { Permission } from './roles.js';

export const IS_PUBLIC_KEY = 'isPublic';
export const PERMISSION_KEY = 'requiredPermission';
export const AUTHENTICATED_ONLY_KEY = 'authenticatedOnly';

/** No authentication required. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Requires a signed-in organization member whose role grants `permission`. */
export const RequirePermission = (permission: Permission) => SetMetadata(PERMISSION_KEY, permission);

/** Requires any signed-in user, including `pending` users with no organization. */
export const AuthenticatedOnly = () => SetMetadata(AUTHENTICATED_ONLY_KEY, true);
