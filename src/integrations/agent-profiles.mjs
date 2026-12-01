import { QUESTOR_MODELS } from './questor-validation.mjs';

export function isZenProfile(profile) {
  return profile === 'zen' || profile === 'zen_legacy';
}

export function isAgentProfile(profile) {
  return profile === 'desktop' || isZenProfile(profile);
}

export function supportsAgentSource(profile, source) {
  if (source === 'ZEN_EMPRESA') return isZenProfile(profile);
  return (profile === 'desktop' || profile === 'zen_legacy') && QUESTOR_MODELS.has(source);
}

export function acceptsFiscalProvider(installationProfile, provider) {
  // Pre-package credentials historically supplied either of these provider names.
  if (installationProfile == null) return provider === 'desktop' || provider === 'zen';
  return (installationProfile === 'desktop' || installationProfile === 'zen_legacy') && provider === installationProfile;
}
