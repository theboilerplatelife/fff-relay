import type {
  GroupId,
  GroupStateResponse,
  HybridSigned,
  PairKeyRequest,
  PairKeyResponse,
  PhotoRequest,
  PhotoResponse,
  PushToken,
  SyncRequest,
  SyncResponse,
  TrailRequest,
  TrailResponse,
} from '@domain/index'

/**
 * The app's only connection to a server. A relay stores signed membership
 * lists and encrypted boxes; it is never trusted with anything readable.
 * Every method rejects with a RelayRequestError on failure.
 */
export interface RelayProvider {
  /** Confirms the URL is a relay speaking this app's protocol version. */
  checkHealth(): Promise<void>
  createGroup(roster: HybridSigned): Promise<GroupStateResponse>
  /**
   * Sends a new member list and, where the owner has changed who the admins are, the new list of
   * admins it is signed under. The relay keeps both or neither.
   */
  replaceRoster(
    groupId: GroupId,
    roster: HybridSigned,
    charter?: HybridSigned,
  ): Promise<GroupStateResponse>
  join(groupId: GroupId, admission: HybridSigned): Promise<GroupStateResponse>
  sync(groupId: GroupId, request: SyncRequest): Promise<SyncResponse>
  deleteGroup(groupId: GroupId): Promise<void>
  /** Sets, or with null clears, where the relay may wake this phone. */
  setPushToken(groupId: GroupId, token: PushToken | null): Promise<void>
  /** Sends or removes this device's photo, and fetches the photos it asks for. */
  photos(groupId: GroupId, request: PhotoRequest): Promise<PhotoResponse>
  /** Sends the pair keys this device made, and fetches the ones other members sent it. */
  pairKeys(groupId: GroupId, request: PairKeyRequest): Promise<PairKeyResponse>
  /**
   * Sends or removes this device's route of the last day, and fetches the routes it asks for.
   * Asked only of a relay whose sync answers say it keeps routes (`trails`).
   */
  trails(groupId: GroupId, request: TrailRequest): Promise<TrailResponse>
}

/** Opens a connection to a relay, signing requests with the given device seed. */
export type ConnectRelay = (relayUrl: string, seed: string) => RelayProvider
