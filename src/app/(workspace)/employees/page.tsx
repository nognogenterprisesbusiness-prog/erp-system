import { EmployeeTradesDialog } from "@/components/workforce/employee-trades-dialog";
import { WorkerIdCardPreview } from "@/components/workforce/worker-id-card-preview";
import { ListFilterBar } from "@/components/ui/list-filter-bar";
import { Suspense } from "react";
import { uuidSchema } from "@nognog/domain";
import { SearchField } from "@/components/ui/search-field";
import { SelectPicker } from "@/components/ui/select-picker";
import { RecordCreateDialog } from "@/components/ui/record-create-dialog";
import { NewEmployeeForm } from "@/components/workforce/employee-form";
import { IntentLink as Link } from "@/components/layout/intent-link";
import { EmployeeTable } from "@/components/workforce/employee-table";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { TableSkeleton } from "@/components/ui/table-skeleton";
import { requireUser } from "@/lib/auth";
import { getEmployees, getEmployeeCategories } from "@/lib/data/workforce";
import { pageNumber } from "@/lib/data/pagination";
import type { EmployeeStatus } from "@/types/database";

const statuses: Array<EmployeeStatus | "all"> = ["all", "active", "inactive", "on_leave", "separated"];
export default async function EmployeesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q : "";
  const parsedCategory = uuidSchema.safeParse(params.category); const categoryId = parsedCategory.success ? parsedCategory.data : "";
  const parsedProject = uuidSchema.safeParse(params.project); const projectId = parsedProject.success ? parsedProject.data : "";
  const status = typeof params.status === "string" && statuses.includes(params.status as EmployeeStatus | "all") ? params.status as EmployeeStatus | "all" : "all";
  const page = pageNumber(params.page);
  const resultPromise = getEmployees({ query, categoryId, projectId, status, page });
  const [categories, projects] = await Promise.all([getEmployeeCategories(), (async()=>{
    if (user.roles.includes("hr")) return (await import("@/lib/data/hr-references")).getHrReferences("project");
    const { createClient } = await import("@/lib/supabase/server");
    const { readAllPages } = await import("@/lib/data/read-all-pages");
    const client=await createClient();
    return readAllPages((from,to)=>client.from("projects").select("id,name").is("archived_at",null).not("status","in","(completed,cancelled)").order("name").order("id").range(from,to),"project filters");
  })()]);
  const pageHref = (target: number) => { const next = new URLSearchParams(); if (query) next.set("q", query); if (categoryId) next.set("category", categoryId); if (projectId) next.set("project", projectId); if (status !== "all") next.set("status", status); next.set("page", String(target)); return `/employees?${next}`; };
  return <>
    <PageHeader eyebrow="Labor and workforce" title="Employees" description={user.canViewPayroll ? "Workers, their project assignments and labor rates." : "Workers assigned to your projects and sites."} action={user.canManageEmployees && <div className="flex flex-wrap gap-2"><EmployeeTradesDialog categories={categories} initialOpen={params.manageTrades === "1"} editId={typeof params.editTrade === "string" ? params.editTrade : undefined} closeHref={pageHref(page)} /><WorkerIdCardPreview projectId={projectId || undefined} label="Print ID cards" /><RecordCreateDialog confirmDiscard title="Add employee" initialOpen={params.create === "1"} closeHref={pageHref(page)}><NewEmployeeForm /></RecordCreateDialog></div>} />
    <ListFilterBar>
      <SearchField key={query} name="q" label="Search employees" defaultValue={query} placeholder="Search name, code, or employment type" />
      <SelectPicker name="category" label="Job / trade" defaultValue={categoryId || "all"} options={[{ value: "all", label: "All jobs / trades" }, ...categories.map((item) => ({ value: item.id, label: item.name }))]} />
      <SelectPicker name="project" label="Assigned project" defaultValue={projectId || "all"} options={[{ value: "all", label: "All assigned projects" }, ...projects.map((item) => ({ value: item.id, label: item.name }))]} />
      <SelectPicker name="status" label="Employment status" defaultValue={status} options={statuses.map((item) => ({ value: item, label: item === "all" ? "All statuses" : item.replace("_", " ") }))} />
    </ListFilterBar>
    <Suspense key={`${query}:${categoryId}:${projectId}:${status}:${page}`} fallback={<TableSkeleton filters={0} />}><EmployeeResults resultPromise={resultPromise} canManage={user.canManageEmployees} pageHref={pageHref} /></Suspense>
  </>;
}

async function EmployeeResults({ resultPromise, canManage, pageHref }: { resultPromise: ReturnType<typeof getEmployees>; canManage: boolean; pageHref: (page: number) => string }) {
  const result = await resultPromise;
  return <><EmployeeTable employees={result.employees} count={result.count} canManage={canManage} />
    {result.pageCount > 1 && <nav className="mt-4 flex items-center justify-end gap-2" aria-label="Employee pages">{result.page > 1 ? <Button variant="outline" size="sm" asChild><Link href={pageHref(result.page - 1)}>Previous</Link></Button> : <Button variant="outline" size="sm" disabled>Previous</Button>}<span className="px-2 text-xs text-slate-500">Page {result.page} of {result.pageCount}</span>{result.page < result.pageCount ? <Button variant="outline" size="sm" asChild><Link href={pageHref(result.page + 1)}>Next</Link></Button> : <Button variant="outline" size="sm" disabled>Next</Button>}</nav>}
  </>;
}
