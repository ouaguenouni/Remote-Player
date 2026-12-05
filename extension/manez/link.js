import { PeerLink } from "../peer-link.js";

export class ClubLink extends PeerLink {
  constructor(keys, onPacket) {
    super(keys, onPacket, { version: 3, prefix: "mc-", presence: { cellEdits: true } });
  }
}
