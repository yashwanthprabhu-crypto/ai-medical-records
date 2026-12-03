import { IsEmail, IsIn, IsString, Length } from 'class-validator';
import { ASSIGNABLE_ROLES, INVITABLE_ROLES } from '../../auth/roles.js';

export class CreateInvitationDto {
  @IsEmail()
  email: string;

  @IsIn(INVITABLE_ROLES)
  role: (typeof INVITABLE_ROLES)[number];
}

export class UpdateMemberRoleDto {
  @IsIn(ASSIGNABLE_ROLES)
  role: (typeof ASSIGNABLE_ROLES)[number];
}

export class AcceptInvitationDto {
  @IsString()
  @Length(64, 64)
  token: string;
}
