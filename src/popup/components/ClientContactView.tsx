import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CLIENT_CONTACT_FROM_EXTENSION_PATH,
  checkExistingContact,
  clientContactFromCandidate,
  fetchClientTypes,
  guessCompanyName,
  saveClientContact,
  searchClients,
  type ClientContactForm,
  type ClientSummary,
  type ClientTypeOption,
  type ExistingContact,
} from "@/lib/client-contact";
import { EXTENSION_VERSION } from "@/lib/endpoints";
import { getExtensionSession } from "@/lib/extension-session";
import type { HeadshotData } from "@/lib/headshot-fetch";
import { headshotDataToFile } from "@/lib/headshot-fetch";
import type { Candidate, User } from "@/types";
import { HeadshotPreview } from "./HeadshotPreview";
import { UserSessionBar } from "./UserSessionBar";

interface ClientContactViewProps {
  user: User;
  tenantName: string | null;
  candidate: Candidate;
  source: string;
  headshot: HeadshotData | null;
  headshotPreview: string | null;
  fetching: boolean;
  onRefetch: () => Promise<void>;
  onLogout: () => void;
  onHeadshotChange: (headshot: HeadshotData | null) => void;
}

const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

export function ClientContactView({
  user,
  tenantName,
  candidate,
  source,
  headshot,
  headshotPreview,
  fetching,
  onRefetch,
  onLogout,
  onHeadshotChange,
}: ClientContactViewProps) {
  const [form, setForm] = useState<ClientContactForm>(() => clientContactFromCandidate(candidate));
  const [companyQuery, setCompanyQuery] = useState(() => guessCompanyName(candidate));
  const [selectedClient, setSelectedClient] = useState<ClientSummary | null>(null);
  const [results, setResults] = useState<ClientSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [clientTypes, setClientTypes] = useState<ClientTypeOption[]>([]);
  const [clientType, setClientType] = useState("");
  const [clientWebsite, setClientWebsite] = useState(() => candidate.companyWebsite ?? "");
  const [existing, setExisting] = useState<ExistingContact | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ message: string; url?: string } | null>(null);

  // Re-seed the form whenever a new profile is fetched.
  useEffect(() => {
    setForm(clientContactFromCandidate(candidate));
    setCompanyQuery(guessCompanyName(candidate));
    setClientWebsite(candidate.companyWebsite ?? "");
    setSelectedClient(null);
    setError(null);
    setSuccess(null);
  }, [candidate]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const types = await fetchClientTypes(await getExtensionSession());
        if (cancelled) return;
        setClientTypes(types);
        const preferred =
          types.find((t) => t.value === "company") ??
          types.find((t) => t.value === "other") ??
          types[0];
        setClientType(preferred?.value ?? "");
      } catch {
        /* the API falls back to a default type */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Has this person already been saved as a contact?
  useEffect(() => {
    if (!form.linkedinUrl.trim() && !form.email.trim()) {
      setExisting(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setChecking(true);
      try {
        const result = await checkExistingContact(form, await getExtensionSession());
        if (!cancelled) setExisting(result.exists ? result : null);
      } catch {
        if (!cancelled) setExisting(null);
      } finally {
        if (!cancelled) setChecking(false);
      }
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [form.linkedinUrl, form.email]);

  // Search tenant clients as the company name is typed.
  useEffect(() => {
    if (selectedClient || companyQuery.trim().length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const found = await searchClients(companyQuery, await getExtensionSession());
        if (!cancelled) setResults(found);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [companyQuery, selectedClient]);

  const exactMatch = useMemo(
    () => results.find((c) => c.name.trim().toLowerCase() === companyQuery.trim().toLowerCase()),
    [results, companyQuery]
  );

  const alreadyUnderSelected =
    !!existing &&
    !!selectedClient &&
    existing.clients.some((c) => c.id === selectedClient.id);

  const willCreateClient = !selectedClient && !exactMatch && companyQuery.trim().length > 0;

  const updateField = (field: keyof ClientContactForm, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    setSuccess(null);
  };

  const handleSave = async () => {
    setError(null);
    setSuccess(null);

    if (!form.firstName.trim() && !form.lastName.trim()) {
      setError("Please enter the contact's name.");
      return;
    }
    const target = selectedClient ?? exactMatch ?? null;
    if (!target && !companyQuery.trim()) {
      setError("Choose an existing client or type a company name to create one.");
      return;
    }

    setSaving(true);
    try {
      const result = await saveClientContact(
        form,
        target
          ? { id: target.id, website: clientWebsite }
          : { name: companyQuery, type: clientType || undefined, website: clientWebsite },
        headshot ? headshotDataToFile(headshot) : null,
        await getExtensionSession()
      );

      const extras: string[] = [];
      if (result.clientCreated) extras.push("new client created");
      if (result.photoUploaded) extras.push("photo saved");
      setSuccess({
        message: extras.length ? `${result.message} (${extras.join(", ")})` : result.message,
        url: result.clientUrl,
      });
      setSelectedClient(result.client);
      setCompanyQuery(result.client.name);
      setExisting((prev) => {
        const clients = prev?.clients ?? [];
        const withClient = clients.some((c) => c.id === result.client.id)
          ? clients
          : [...clients, { ...result.client, url: result.clientUrl }];
        return { exists: true, contact: prev?.contact, clients: withClient };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save contact.");
    } finally {
      setSaving(false);
    }
  };

  const busy = saving || fetching;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto overscroll-y-contain px-4 pb-3 pt-4">
        <UserSessionBar user={user} tenantName={tenantName} onLogout={onLogout} />

        {fetching && (
          <div className="flex items-center gap-2 rounded-md bg-muted p-2.5 text-sm text-muted-foreground">
            <div className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary" />
            Fetching profile from current tab...
          </div>
        )}

        {!fetching && source !== "linkedin" && (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-800">
            Open a LinkedIn profile to fill in the contact automatically, or enter the details below.
          </div>
        )}

        {existing && (
          <div className="space-y-1.5 rounded-md border border-blue-200 bg-blue-50 p-2.5 text-sm text-blue-900">
            <p className="font-medium">
              Already a contact in Applybox — saving will not create a duplicate.
            </p>
            {existing.clients.length > 0 ? (
              <ul className="space-y-0.5">
                {existing.clients.map((c) => (
                  <li key={c.id}>
                    {c.url ? (
                      <a
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary underline hover:no-underline"
                      >
                        {c.name}
                      </a>
                    ) : (
                      c.name
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs">Not linked to any client yet.</p>
            )}
          </div>
        )}

        <h2 className="text-sm font-semibold text-foreground">Client</h2>

        <div className="space-y-1">
          <Label htmlFor="client-company">Company / Client</Label>
          {selectedClient ? (
            <div className="flex items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-sm">
              <span className="truncate font-medium">{selectedClient.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                disabled={busy}
                onClick={() => {
                  setSelectedClient(null);
                  setSuccess(null);
                }}
              >
                Change
              </Button>
            </div>
          ) : (
            <>
              <Input
                id="client-company"
                value={companyQuery}
                placeholder="Search clients or type a new company name"
                onChange={(e) => {
                  setCompanyQuery(e.target.value);
                  setSuccess(null);
                }}
                disabled={busy}
                autoComplete="off"
              />
              {searching && <p className="text-xs text-muted-foreground">Searching clients...</p>}
              {results.length > 0 && (
                <ul className="max-h-44 overflow-y-auto rounded-md border bg-card text-sm">
                  {results.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-muted"
                        onClick={() => {
                          setSelectedClient(c);
                          setCompanyQuery(c.name);
                          setSuccess(null);
                        }}
                      >
                        <span className="truncate">{c.name}</span>
                        {c.town && <span className="shrink-0 text-xs text-muted-foreground">{c.town}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {willCreateClient && (
                <div className="space-y-1 pt-1">
                  <p className="text-xs text-muted-foreground">
                    No matching client selected — a new client “{companyQuery.trim()}” will be created.
                  </p>
                  {clientTypes.length > 0 && (
                    <>
                      <Label htmlFor="client-type">Client type</Label>
                      <select
                        id="client-type"
                        className={selectClass}
                        value={clientType}
                        onChange={(e) => setClientType(e.target.value)}
                        disabled={busy}
                      >
                        {clientTypes.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="space-y-1">
          <Label htmlFor="client-website">Company website (optional)</Label>
          <Input
            id="client-website"
            type="url"
            value={clientWebsite}
            placeholder="https://"
            onChange={(e) => {
              setClientWebsite(e.target.value);
              setSuccess(null);
            }}
            disabled={busy}
          />
          {!willCreateClient && clientWebsite.trim() && (
            <p className="text-xs text-muted-foreground">
              Added to the client only if it has no website yet.
            </p>
          )}
        </div>

        <h2 className="pt-1 text-sm font-semibold text-foreground">Contact</h2>

        <HeadshotPreview
          previewUrl={headshotPreview}
          loading={fetching}
          disabled={busy}
          onRemove={() => onHeadshotChange(null)}
        />

        <div className="grid gap-2.5">
          {(
            [
              ["firstName", "First Name", "text"],
              ["lastName", "Last Name", "text"],
              ["headline", "Headline / Position", "text"],
              ["linkedinUrl", "LinkedIn URL", "url"],
              ["email", "Email (optional)", "email"],
              ["phone", "Phone (optional)", "tel"],
            ] as const
          ).map(([field, label, type]) => (
            <div key={field} className="space-y-1">
              <Label htmlFor={`contact-${field}`}>{label}</Label>
              <Input
                id={`contact-${field}`}
                type={type}
                value={form[field]}
                onChange={(e) => updateField(field, e.target.value)}
                disabled={busy}
              />
            </div>
          ))}
        </div>

        {error && <div className="rounded-md bg-destructive/10 p-2.5 text-sm text-destructive">{error}</div>}
        {success && (
          <div className="space-y-2 rounded-md bg-green-50 p-2.5 text-sm text-green-700">
            <p>{success.message}</p>
            {success.url && (
              <a
                href={success.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex font-medium text-primary underline hover:no-underline"
              >
                Open client in Applybox
              </a>
            )}
          </div>
        )}

        <p className="text-center text-[10px] text-muted-foreground">
          v{EXTENSION_VERSION} · saves to {CLIENT_CONTACT_FROM_EXTENSION_PATH}
        </p>
      </div>

      <div className="shrink-0 border-t border-border bg-white px-4 py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.06)]">
        <div className="flex gap-2">
          <Button
            variant="outline"
            className="flex-1 bg-white hover:bg-white"
            onClick={() => void onRefetch()}
            disabled={busy}
          >
            {fetching ? "Fetching..." : "Re-fetch from page"}
          </Button>
          <Button
            className="flex-1"
            onClick={handleSave}
            disabled={busy || checking || alreadyUnderSelected}
            title={alreadyUnderSelected ? "This contact is already saved under this client" : undefined}
          >
            {saving
              ? "Saving..."
              : alreadyUnderSelected
                ? "Already saved"
                : existing
                  ? "Link to client"
                  : "Save as Client contact"}
          </Button>
        </div>
      </div>
    </div>
  );
}
