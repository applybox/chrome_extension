import type { Candidate } from "@/types";
import { apiFetch, apiUpload } from "./api";
import type { ExtensionSession } from "./extension-session";

export const CLIENT_CONTACT_FROM_EXTENSION_PATH = "/clients/contact-from-extension";
const CLIENT_CONTACT_CHECK_PATH = "/clients/contact-from-extension/check";

export interface ClientSummary {
  id: string;
  name: string;
  url?: string;
  town?: string | null;
}

export interface ClientTypeOption {
  name: string;
  value: string;
}

export interface ClientContactForm {
  firstName: string;
  lastName: string;
  headline: string;
  email: string;
  phone: string;
  linkedinUrl: string;
}

export interface ExistingContact {
  exists: boolean;
  message?: string;
  contact?: { id: number; name: string; headline?: string | null; position?: string | null };
  clients: ClientSummary[];
}

export interface SaveClientContactResult {
  message: string;
  clientCreated: boolean;
  contactCreated: boolean;
  alreadyExists: boolean;
  linked: boolean;
  photoUploaded: boolean;
  client: ClientSummary;
  clientUrl?: string;
}

export function clientContactFromCandidate(candidate: Candidate): ClientContactForm {
  return {
    firstName: candidate.firstName,
    lastName: candidate.lastName,
    headline: candidate.jobTitle,
    email: candidate.email,
    phone: candidate.phone,
    linkedinUrl: candidate.profileUrl,
  };
}

/**
 * Best guess at the person's current company: the first experience entry
 * ("Title\nCompany · Full-time\n…"), else "… at Company" in the headline.
 */
export function guessCompanyName(candidate: Candidate): string {
  if (candidate.company?.trim()) return candidate.company.trim();

  const firstEntry = candidate.experience.split(/\n{2,}/)[0] ?? "";
  const lines = firstEntry.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines[1] && !/\d{4}|present/i.test(lines[1])) {
    const company = lines[1].split(/\s+·\s+/)[0]?.trim();
    if (company && company.length <= 120) return company;
  }

  // "Managing Director @ MAT Recruitment - Disrupter and …" → "MAT Recruitment"
  const atMatch = candidate.jobTitle.match(/(?:^|\s)(?:at|@)\s*([^|•·,]+)/i);
  if (atMatch?.[1]) {
    const company = atMatch[1].split(/\s+[-–—]\s+|\s+\/\s+/)[0].trim();
    if (company && company.length <= 80) return company;
  }

  return "";
}

export async function checkExistingContact(
  form: Pick<ClientContactForm, "linkedinUrl" | "email">,
  session: ExtensionSession
): Promise<ExistingContact> {
  const linkedin = form.linkedinUrl.trim();
  const email = form.email.trim();
  if (!linkedin && !email) return { exists: false, clients: [] };

  const body: Record<string, string> = {};
  if (linkedin) body.linkedin_url = linkedin;
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) body.email = email;

  const response = await apiFetch<{
    exists: boolean;
    message?: string;
    contact?: ExistingContact["contact"];
    clients?: ClientSummary[];
  }>(CLIENT_CONTACT_CHECK_PATH, {
    method: "POST",
    token: session.authToken,
    tenantId: session.activeTenantId,
    body: JSON.stringify(body),
  });

  return {
    exists: response.exists,
    message: response.message,
    contact: response.contact,
    clients: response.clients ?? [],
  };
}

export async function searchClients(
  query: string,
  session: ExtensionSession
): Promise<ClientSummary[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const params = new URLSearchParams({ q, perPage: "8", sort: "name", order: "asc" });
  const response = await apiFetch<{ data?: Array<{ id: string; name: string; town?: string | null }> }>(
    `/clients?${params.toString()}`,
    { method: "GET", token: session.authToken, tenantId: session.activeTenantId }
  );

  return (response.data ?? []).map((c) => ({ id: c.id, name: c.name, town: c.town }));
}

export async function fetchClientTypes(session: ExtensionSession): Promise<ClientTypeOption[]> {
  const response = await apiFetch<{ data?: unknown[] }>("/data/tenant/client-types", {
    method: "GET",
    token: session.authToken,
    tenantId: session.activeTenantId,
  });

  const raw = (response.data ?? []).flatMap((entry) => (Array.isArray(entry) ? entry : [entry]));
  const seen = new Set<string>();
  const options: ClientTypeOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { name, value } = item as { name?: string; value?: string };
    if (!value || seen.has(value)) continue;
    seen.add(value);
    options.push({ name: name || value, value });
  }
  return options;
}

export async function saveClientContact(
  form: ClientContactForm,
  client: { id?: string; name?: string; type?: string; website?: string },
  photo: File | null,
  session: ExtensionSession
): Promise<SaveClientContactResult> {
  const formData = new FormData();
  if (client.id) {
    formData.append("client_id", client.id);
  } else if (client.name) {
    formData.append("client_name", client.name.trim());
    if (client.type) formData.append("client_type", client.type);
  }
  // New clients get it; an existing client only gets it if it has no website yet.
  if (client.website?.trim()) formData.append("client_website", client.website.trim().slice(0, 255));

  formData.append("first_name", form.firstName.trim() || "Unknown");
  if (form.lastName.trim()) formData.append("last_name", form.lastName.trim());
  if (form.headline.trim()) formData.append("headline", form.headline.trim().slice(0, 300));
  if (form.email.trim()) formData.append("email", form.email.trim());
  if (form.phone.trim()) formData.append("phone", form.phone.trim());
  if (form.linkedinUrl.trim()) formData.append("linkedin_url", form.linkedinUrl.trim());
  if (photo && photo.size >= 80) formData.append("photo", photo, photo.name || "photo.jpg");

  const response = await apiUpload<{
    message: string;
    client_created: boolean;
    contact_created: boolean;
    already_exists: boolean;
    linked: boolean;
    photo_uploaded: boolean;
    client: ClientSummary;
    client_url?: string;
  }>(CLIENT_CONTACT_FROM_EXTENSION_PATH, formData, {
    token: session.authToken,
    tenantId: session.activeTenantId,
  });

  return {
    message: response.message,
    clientCreated: response.client_created,
    contactCreated: response.contact_created,
    alreadyExists: response.already_exists,
    linked: response.linked,
    photoUploaded: response.photo_uploaded,
    client: response.client,
    clientUrl: response.client_url,
  };
}
