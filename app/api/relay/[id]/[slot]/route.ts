import { NextResponse } from 'next/server';
import { deleteChannel, putBox, takeBox, type RelaySlot } from '@/lib/relay';

type Ctx = { params: Promise<{ id: string; slot: string }> };

function slotOf(raw: string): RelaySlot | null {
  return raw === 'up' || raw === 'down' || raw === 'ack' ? raw : null;
}

/** Deposit an encrypted box (opaque base64). Body: { box }. */
export async function PUT(req: Request, ctx: Ctx) {
  const { id, slot: rawSlot } = await ctx.params;
  const slot = slotOf(rawSlot);
  if (!slot)
    return NextResponse.json({ error: 'unknown slot' }, { status: 404 });
  const body = await req.json().catch(() => null);
  const box = typeof body?.box === 'string' ? body.box : null;
  if (!box)
    return NextResponse.json({ error: 'box required' }, { status: 400 });

  switch (putBox(id.toLowerCase(), slot, box)) {
    case 'ok':
      return NextResponse.json({ ok: true });
    case 'bad_id':
      return NextResponse.json({ error: 'bad channel id' }, { status: 400 });
    case 'too_big':
      return NextResponse.json({ error: 'box too big' }, { status: 413 });
    case 'full':
      return NextResponse.json(
        { error: 'relay full, retry later' },
        { status: 503 },
      );
    case 'conflict':
      return NextResponse.json({ error: 'already delivered' }, { status: 409 });
    case 'no_session':
      return NextResponse.json({ error: 'session expired' }, { status: 410 });
  }
}

/** The watch destroys a channel it abandons (any slot in the URL works). */
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  deleteChannel(id.toLowerCase());
  return NextResponse.json({ ok: true });
}

/**
 * Take a box (single-use). 204 while the slot is empty — pollers ask every few
 * seconds, and a 404 there would both flood the logs and hide the answer that
 * matters: 404 means the channel itself is gone, so stop asking.
 */
export async function GET(_req: Request, ctx: Ctx) {
  const { id, slot: rawSlot } = await ctx.params;
  const slot = slotOf(rawSlot);
  if (!slot)
    return NextResponse.json({ error: 'unknown slot' }, { status: 404 });

  const result = takeBox(id.toLowerCase(), slot);
  if (result.status === 'bad_id')
    return NextResponse.json({ error: 'bad channel id' }, { status: 400 });
  // 204 carries no body: NextResponse.json would throw on a null-body status.
  if (result.status === 'empty') return new NextResponse(null, { status: 204 });
  if (result.status === 'no_channel')
    return NextResponse.json({ error: 'no channel' }, { status: 404 });
  return NextResponse.json({ box: result.box });
}
