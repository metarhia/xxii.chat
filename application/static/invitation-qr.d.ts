import type { QrCode } from './qr.js';

declare function invitationQr(link: string): QrCode;
declare function readInvitationImage(image: ImageData): string | null;
export { invitationQr, readInvitationImage };
