// Tagging people in a group message so their phone actually notifies them.

const userOf = (jid) => jid.split('@')[0].split(':')[0];

/**
 * WhatsApp groups address members either by phone number or by a private "@lid" id. A tag
 * only lights up when it uses the id the group uses, both in the list of mentioned ids and
 * in the "@..." written in the text. Given the group's participants (as Baileys reports
 * them: { id, phoneNumber? }), swaps each phone-number tag for that member's group id.
 * Members not found in the list are left as they are. Returns { text, mentions }.
 */
export function tagsForGroup(participants, text, mentions) {
  const ids = mentions.map((jid) => {
    const p = (participants ?? []).find((x) => x.id === jid || x.phoneNumber === jid);
    if (!p || p.id === jid) return jid;
    text = text.replaceAll(`@${userOf(jid)}`, `@${userOf(p.id)}`);
    return p.id;
  });
  return { text, mentions: ids };
}
