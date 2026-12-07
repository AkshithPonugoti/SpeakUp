import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Plus, Building, Users, Clock } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";

type Organization = {
  id: string;
  name: string;
  slug: string;
  role: string;
};

export default function Organizations() {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [loading, setLoading] = useState(true);
  const [orgName, setOrgName] = useState("");
  const [orgSlug, setOrgSlug] = useState("");

  useEffect(() => {
    fetch("/api/organizations", { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error("Unable to load organizations.");
        return r.json();
      })
      .then((data) => setOrganizations(data.organizations ?? []))
      .catch(() => toast.error("Unable to load organizations."))
      .finally(() => setLoading(false));
  }, []);

  const createOrg = async () => {
    if (!orgName.trim() || !orgSlug.trim()) return;
    try {
      const res = await fetch("/api/organizations", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: orgName.trim(), slug: orgSlug.trim() }),
      });
      if (!res.ok) throw new Error("Unable to create organization.");
      const org = await res.json();
      setOrganizations((prev) => [...prev, { ...org, role: "admin" }]);
      setOrgName("");
      setOrgSlug("");
      toast.success("Organization created.");
    } catch {
      toast.error("Unable to create organization.");
    }
  };

  if (loading) return <div className="mx-auto max-w-xl p-8 text-center">Loading…</div>;

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6 md:p-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-fluid-page-title font-bold">Teams & Organizations</h1>
          <p className="text-muted-foreground">Manage organization workspaces and assignments.</p>
        </div>
        <Link href="/practice"><Button variant="outline"><Clock className="mr-2 h-4 w-4" /> Back to Practice</Button></Link>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {organizations.map((org) => (
          <Card key={org.id}>
            <CardContent className="p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold flex items-center gap-2">
                    <Building className="w-4 h-4 text-primary" /> {org.name}
                  </h3>
                  <p className="text-xs text-muted-foreground">{org.slug} · {org.role}</p>
                </div>
                <Link href={`/organizations/${org.id}`}>
                  <Button size="sm">Open workspace</Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        ))}
        {organizations.length === 0 && (
          <Card>
            <CardContent className="p-8 text-center">
              <p className="text-muted-foreground">No organizations yet.</p>
            </CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardContent className="p-5">
          <h3 className="font-semibold mb-3">Create organization</h3>
          <p className="text-sm text-muted-foreground mb-3">Create a workspace for your team or cohort.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="Organization name"
              className="rounded-lg border bg-background px-3 py-2 text-sm"
            />
            <input
              value={orgSlug}
              onChange={(e) => setOrgSlug(e.target.value)}
              placeholder="slug (e.g. acme-corp)"
              className="rounded-lg border bg-background px-3 py-2 text-sm"
            />
          </div>
          <Button onClick={createOrg} className="w-full sm:w-auto mt-3">
            <Plus className="mr-2 h-4 w-4" /> Create
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
