/** Domains that may never be used as a data source (forums, chat, social media, paywalled data vendors). */
export const BLOCKED_DOMAINS = [
  'reddit.com', 'redd.it', 'discord.com', 'discord.gg', 'discordapp.com', '4chan.org', '4channel.org', '8kun.top',
  'x.com', 'twitter.com', 't.co', 'facebook.com', 'fb.com', 'instagram.com', 'threads.net', 'tiktok.com',
  'linkedin.com', 'telegram.org', 't.me', 'whatsapp.com', 'quora.com', 'stackexchange.com', 'mastodon.social',
  'bsky.app', 'truthsocial.com', 'gab.com', 'parler.com', 'youtube.com', 'snapchat.com', 'tumblr.com',
  'crunchbase.com', 'pitchbook.com', 'bloomberg.com', 'reuters.com', 'refinitiv.com', 'orbis.bvdinfo.com',
  'bvdinfo.com', 'opencorporates.com', 'opensanctions.org', 'factiva.com', 'lexisnexis.com', 'spglobal.com',
  'dnb.com', 'zoominfo.com', 'cbinsights.com', 'preqin.com', 'capitaliq.com',
];

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isBlockedUrl(url: string): boolean {
  const h = hostOf(url);
  if (!h) return true;
  return BLOCKED_DOMAINS.some((d) => h === d || h.endsWith('.' + d));
}

export interface SourcePolicyInput {
  base_url: string;
  requires_payment?: boolean;
  is_free_verified?: boolean;
}

/** Returns a rejection reason, or null when the source is allowed. */
export function validateSource(src: SourcePolicyInput): string | null {
  if (isBlockedUrl(src.base_url)) return `domain ${hostOf(src.base_url) || src.base_url} is on the blocklist`;
  if (src.requires_payment) return 'source requires payment or a subscription';
  if (src.is_free_verified === false) return 'source has not been verified as free';
  return null;
}
