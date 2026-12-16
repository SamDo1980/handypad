import { element } from '../lib/dom.js';
import { language, t } from '../lib/locale.js';
import { corporate } from '../data/corporate.js';

// Footer: one navy ocean band — company name and tax code on the left, a CONTACT heading over the
// five contact links (two columns) on the right. The filled icons are the specs catalogue's own;
// Zalo uses its app icon.
const ICONS = {
  mail: '<path fill="currentColor" d="M3.5 4.5h17A1.5 1.5 0 0 1 22 6v12a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 18V6a1.5 1.5 0 0 1 1.5-1.5zm.8 2.2v.4l7.7 5.4 7.7-5.4v-.4zm15.4 2.8-7.1 5a1 1 0 0 1-1.2 0l-7.1-5v7.8h15.4z"/>',
  globe: '<g fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9.2"/><ellipse cx="12" cy="12" rx="4" ry="9.2"/><path d="M2.8 12h18.4M4.5 7h15M4.5 17h15"/></g>',
  facebook: '<path fill="currentColor" d="M12 2a10 10 0 0 0-1.6 19.9v-7H7.9V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.5h-1.2c-1.2 0-1.6.8-1.6 1.6V12h2.8l-.4 2.9h-2.4v7A10 10 0 0 0 12 2z"/>',
  download: '<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14"/>',
  whatsapp: '<path fill="currentColor" d="M12 2a9.9 9.9 0 0 0-8.5 15l-1.4 5 5.2-1.4A9.9 9.9 0 1 0 12 2zm0 18.1a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3.1.8.8-3-.2-.3A8.2 8.2 0 1 1 12 20.1zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.6.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2s.2-1.1.1-1.2l-.4-.3z"/>',
};

function contactLink(label, href, iconName) {
  const link = element('a', 'footer-link');
  link.href = href;
  if (href.startsWith('https:')) { link.target = '_blank'; link.rel = 'noopener'; }
  if (iconName === 'zalo') {
    const image = element('img', 'footer-link-icon');
    image.src = './assets/contact/zalo.png';
    image.alt = '';
    image.width = 24;
    image.height = 24;
    link.append(image);
  } else {
    const holder = element('span', 'footer-link-icon');
    // Only the static paths above are used.
    holder.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[iconName]}</svg>`;
    link.append(holder);
  }
  link.append(element('span', '', label));
  return link;
}

// The four sales policies (bilingual .docx, one file for both languages). Clicking downloads the file.
// When a policy is updated, add the new file under a new version number so cached copies are not served.
const POLICIES = [
  { label: 'Privacy Policy', file: 'handyman-privacy-policy-v5.docx', name_vi: 'Chinh-sach-bao-mat-thong-tin-Handyman.docx', name_en: 'Handyman-Privacy-Policy.docx' },
  { label: 'Shipping Policy', file: 'handyman-shipping-policy-v6.docx', name_vi: 'Chinh-sach-van-chuyen-Handyman.docx', name_en: 'Handyman-Shipping-Policy.docx' },
  { label: 'Cancellation and Refund Policy', file: 'handyman-cancellation-refund-policy-v8.docx', name_vi: 'Chinh-sach-huy-giao-dich-va-hoan-tien-Handyman.docx', name_en: 'Handyman-Cancellation-and-Refund-Policy.docx' },
  { label: 'Complaint Handling Policy', file: 'handyman-complaint-handling-policy-v5.docx', name_vi: 'Chinh-sach-xu-ly-khieu-nai-Handyman.docx', name_en: 'Handyman-Complaint-Handling-Policy.docx' },
];

function policyLink({ label, file, name_vi, name_en }) {
  const link = element('a', 'footer-policy-link');
  link.href = `./assets/policies/${file}`;
  link.download = language === 'vi' ? name_vi : name_en;
  link.type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const holder = element('span', 'footer-link-icon');
  holder.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS.download}</svg>`;
  link.append(holder, element('span', '', t(label)));
  return link;
}

export function createFooter() {
  const footer = element('footer', 'site-footer');
  const band = element('div', 'footer-band');
  const inner = element('div', 'container footer-inner');

  // Left: company block — name and tax code.
  const company = element('div', 'footer-company');
  company.append(
    element('p', 'footer-company-name', language === 'vi' ? corporate.footer_name_vi : corporate.footer_name_en),
    element('p', 'footer-company-tax', `${t('Tax code')}: ${corporate.tax_code}`),
  );
  // "Đã đăng ký Bộ Công Thương" badge, linking to the official registration record.
  const badge = element('a', 'footer-badge');
  badge.href = corporate.moit_href; badge.target = '_blank'; badge.rel = 'noopener';
  const badgeImage = element('img');
  badgeImage.src = './assets/badges/bct-registered.png';
  badgeImage.alt = t('Registered with the Ministry of Industry and Trade');
  badgeImage.width = 690; badgeImage.height = 260; badgeImage.loading = 'lazy'; badgeImage.decoding = 'async';
  badge.append(badgeImage);
  company.append(badge);

  // Right: CONTACT heading over the five links in two columns.
  const contact = element('nav', 'footer-contact');
  contact.id = 'contact';
  contact.setAttribute('aria-labelledby', 'footer-contact-title');
  const heading = element('h2', 'footer-title', t('Contact'));
  heading.id = 'footer-contact-title';
  const links = element('div', 'footer-links');
  const digits = corporate.phone_href.replace(/\D/g, '');
  links.append(
    contactLink(corporate.email, `mailto:${corporate.email}`, 'mail'),
    contactLink(corporate.website, corporate.website_href, 'globe'),
    contactLink('Facebook', corporate.facebook_href, 'facebook'),
    contactLink('WhatsApp', `https://wa.me/${digits}`, 'whatsapp'),
    contactLink(corporate.zalo_label, corporate.zalo_href, 'zalo'),
  );
  contact.append(heading, links);

  // Middle: POLICIES heading over the four policies, as downloads.
  const policies = element('nav', 'footer-policies');
  policies.setAttribute('aria-labelledby', 'footer-policies-title');
  const policiesHeading = element('h2', 'footer-title', t('Policies'));
  policiesHeading.id = 'footer-policies-title';
  const policyLinks = element('div', 'footer-policy-links');
  policyLinks.append(...POLICIES.map(policyLink));
  policies.append(policiesHeading, policyLinks);

  inner.append(company, policies, contact);
  band.append(inner);
  footer.append(band);
  return footer;
}
