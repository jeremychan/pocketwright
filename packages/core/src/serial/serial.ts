/**
 * Serial port (SB/SC) with link-cable support.
 *
 * No link attached: internal-clock transfers shift in 1 bits, exactly
 * as before (test ROM serial output behaviour is unchanged).
 *
 * Local link (`linkPeer`): bit-level, like hardware. The master
 * (internal clock) shifts bits out; the peer, if it has an
 * external-clock transfer armed, shifts its bits back simultaneously
 * and completes with a serial IRQ after 8 bits. If the peer has no
 * transfer armed the master shifts in 1s, as on real hardware.
 *
 * Network transport (`byteTransport`): byte-level, for link over the
 * internet where bit timing cannot survive RTT. When an
 * internal-clock transfer starts, the byte is handed to the transport;
 * shifting stalls until the peer byte arrives via the callback, then
 * its bits shift in on the normal serial clock. The receiving side
 * calls `receiveByte`, which completes its armed external-clock
 * transfer and returns the byte it had queued, so a relay can swap
 * bytes between two instances. If both sides start as master, each
 * transport call simply receives the other's byte.
 */
export type SerialByteTransport = (
  byte: number,
  done: (inByte: number) => void,
) => void;

export class Serial {
  sb = 0; sc = 0;
  private out = "";
  // Timed transfer (SameBoy GB_serial_master_edge): the serial master
  // clock toggles on each falling edge of DIV bit 7 (every 256 T);
  // a bit shifts on every second edge, so 8 bits take ~4096 T with
  // phase set by the DIV counter alignment at transfer start.
  private masterClock = true;
  private prevDivBit7 = 1;
  private shiftCount = 0;
  private outByte = 0;
  irqSink: (() => void) | null = null;
  /** Bit-level link peer (same process). Set via GameBoy.linkTo. */
  linkPeer: Serial | null = null;
  /** Byte-level network transport. Mutually exclusive with linkPeer. */
  byteTransport: SerialByteTransport | null = null;
  private transportPending = false;
  private transportInByte: number | null = null;

  reset(): void {
    this.sb = 0; this.sc = 0; this.out = "";
    this.masterClock = true;
    this.prevDivBit7 = 1;
    this.shiftCount = 0;
    this.transportPending = false;
    this.transportInByte = null;
  }
  read(addr: number): number { return addr === 0xff01 ? this.sb : this.sc; }
  write(addr: number, v: number): void {
    if (addr === 0xff01) this.sb = v;
    else {
      const wasTransferring = (this.sc & 0x81) === 0x81;
      const wasArmed = (this.sc & 0x80) !== 0;
      this.sc = v;
      if (!wasTransferring && (v & 0x81) === 0x81) {
        this.outByte = this.sb;
        this.shiftCount = 0;
        if (this.byteTransport && !this.linkPeer) {
          this.transportPending = true;
          this.transportInByte = null;
          this.byteTransport(this.outByte, (inByte) => {
            this.transportInByte = inByte & 0xff;
            this.transportPending = false;
          });
        }
      } else if (!wasArmed && (v & 0x81) === 0x80) {
        // External-clock transfer armed: queue byte for the peer.
        this.outByte = this.sb;
        this.shiftCount = 0;
      }
    }
  }

  /** One master clock edge from a linked peer. Returns our out bit. */
  shiftFromMaster(inBit: number): number {
    if ((this.sc & 0x81) !== 0x80) return 1; // no external transfer armed
    const outBit = (this.sb >> 7) & 1;
    this.sb = ((this.sb << 1) | (inBit & 1)) & 0xff;
    this.shiftCount++;
    if (this.shiftCount === 8) this.complete();
    return outBit;
  }

  /**
   * Byte arrived from a network peer. If an external-clock transfer is
   * armed, it completes with this byte and our queued byte is
   * returned for the relay to send back. Otherwise returns null.
   */
  receiveByte(byte: number): number | null {
    if ((this.sc & 0x81) !== 0x80) return null;
    const reply = this.outByte;
    this.sb = byte & 0xff;
    this.complete();
    return reply;
  }

  private complete(): void {
    this.shiftCount = 0;
    this.sc &= 0x7f;
    this.out += String.fromCharCode(this.outByte);
    this.irqSink?.();
  }

  tick(divCounter: number): void {
    const bit7 = (divCounter >> 7) & 1;
    if (this.prevDivBit7 === 1 && bit7 === 0) {
      this.masterClock = !this.masterClock;
      if (!this.masterClock && (this.sc & 0x81) === 0x81) {
        if (this.transportPending) {
          // Network byte not back yet: hold the transfer rather than
          // shifting in 1s. Games wait on the serial IRQ.
        } else {
          const outBit = (this.sb >> 7) & 1;
          let inBit: number;
          if (this.linkPeer) inBit = this.linkPeer.shiftFromMaster(outBit);
          else if (this.transportInByte !== null)
            inBit = (this.transportInByte >> (7 - this.shiftCount)) & 1;
          else inBit = 1;
          this.shiftCount++;
          this.sb = ((this.sb << 1) | inBit) & 0xff;
          if (this.shiftCount === 8) {
            this.transportInByte = null;
            this.complete();
          }
        }
      }
    }
    this.prevDivBit7 = bit7;
  }
  getOutput(): string { return this.out; }
  serialize(): unknown { return { sb: this.sb, sc: this.sc, out: this.out }; }
  deserialize(s: any): void { this.sb = s.sb ?? 0; this.sc = s.sc ?? 0; this.out = s.out ?? ""; }
}
