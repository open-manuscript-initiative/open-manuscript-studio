export function institutionInvitationExpiry(now: Date): Date {
  return new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
}
export function canRespondToInstitutionInvitation(input: { expectedUserId: string; invitationUserId: string; status: string; expiresAt: Date; accountActive: boolean; institutionActive: boolean }, now: Date): boolean {
  return input.expectedUserId === input.invitationUserId && input.accountActive && input.institutionActive && input.status === 'pending' && now < input.expiresAt;
}
