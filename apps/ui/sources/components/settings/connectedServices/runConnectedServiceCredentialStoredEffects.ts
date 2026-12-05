import type { ConnectedServiceId } from '@happier-dev/protocol';

import { sync } from '@/sync/sync';

import { recordSignedInProfile } from '@/sync/domains/connectedServices/sessionSignInAdoption';
import { invalidateConnectedServiceGroupsRefreshSignal } from '@/sync/domains/connectedServices/connectedServiceGroupsRefreshSignal';

export async function runConnectedServiceCredentialStoredEffects(params: Readonly<{
    serviceId: ConnectedServiceId;
    profileId: string;
}>): Promise<void> {
    recordSignedInProfile(params);
  await sync.refreshProfile();
    invalidateConnectedServiceGroupsRefreshSignal();
}
