export function isZenProfile(profile) {
  return profile === 'zen' || profile === 'zen_legacy';
}

export function isAgentProfile(profile) {
  return profile === 'desktop' || isZenProfile(profile);
}
