import { z } from "zod";
import { uuidSchema } from "./common";
import {
  submitMaterialRequestSchema,
  decideMaterialRequestSchema,
  receiveRequestWithInspectionSchema,
  cancelMaterialRequestSchema,
} from "./material-requests";
import { siteConsumptionInputSchema } from "./inventory";
import { assetKinds, equipmentRequestInputSchema } from "./assets";
import { equipmentUsageSchema } from "./project-costs";
import { materialSourcingSchema } from "./material-sourcing";
import { submitSitePurchaseSchema, mobileSitePurchaseSchema, vehicleFuelReceiptSchema, siteReceiptExpenseSchema } from "./procurement";
import {
  dailyReportInputSchema,
  dailyReportReviewSchema,
} from "./daily-reports";
import { projectProgressInputSchema } from "./project-operations";

const number = z.coerce.number().finite();
const text = z.string().nullable();
const page = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    count: number,
    page: number,
    pageSize: number,
  });
export const mobileQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  search: z.string().trim().max(100).default(""),
  projectId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
  vehicleId: uuidSchema.optional(),
  siteId: uuidSchema.optional(),
  assetKind: z.enum(assetKinds).optional(),
  id: uuidSchema.optional(),
  date: z.iso.date().optional(),
  transactionType: z.literal("MATERIAL_CONSUMPTION").optional(),
  linked: z.enum(["true", "false"]).default("true"),
  identifier: z.string().trim().max(200).optional(),
});
const projectMobileRoles = ["foreman", "engineer"] as const;
export const mobileRoles = [...projectMobileRoles, "driver", "warehouse_staff"] as const;
const project = z.object({
  id: uuidSchema,
  code: z.string(),
  name: z.string(),
  address: z.string(),
  description: text,
  status: z.string(),
  start_date: z.string(),
  target_completion_date: z.string(),
  photo_path: text,
  progress: number.nullable(),
  assignment_role: z.enum(projectMobileRoles),
  site_permissions: z.array(
    z.object({
      id: uuidSchema,
      can_record: z.boolean(),
      can_review: z.boolean(),
    }),
  ),
});
const site = z.object({
  id: uuidSchema,
  project_id: uuidSchema,
  name: z.string(),
  address: z.string(),
  description: text,
  status: z.string(),
  location_id: uuidSchema.nullable(),
});
const choice = z.object({ id: uuidSchema, name: z.string() });
const request = z.object({
  id: uuidSchema,
  request_number: z.string(),
  project_id: uuidSchema,
  project_site_id: uuidSchema,
  required_date: z.string(),
  purpose: z.string(),
  status: z.string(),
  requested_by: uuidSchema,
  source_warehouse_name: z.string(),
  source_warehouse_id: uuidSchema.nullable().optional(),
  requested_at: z.string(),
  decision_reason: text,
  delivery_stage: z.enum(["ready", "upcoming", "partial", "received", "settled"]).nullable().optional(),
  project_name: z.string().optional(),
  site_name: z.string().optional(),
});
const requestLine = z.object({
  id: uuidSchema,
  material_id: uuidSchema,
  unit_of_measure_id: uuidSchema,
  requested_quantity: number,
  approved_quantity: number,
  name: z.string(),
  unit: z.string(),
  photo_path: text.optional(),
  site_on_hand: number.nullable().optional(),
  site_available: number.nullable().optional(),
});
const report = z.object({
  id: uuidSchema,
  report_number: z.string(),
  project_id: uuidSchema,
  project_site_id: uuidSchema,
  report_date: z.string(),
  prepared_by: uuidSchema,
  status: z.string(),
  work_description: z.string(),
  accomplishments: z.string(),
  weather_conditions: text,
  issues_encountered: text,
  site_observations: text,
  general_remarks: text,
  photo_path: text,
});
const event = z.object({
  id: uuidSchema,
  event_type: z.string(),
  occurred_at: z.string(),
});
export const mobileResponseSchemas = {
  session: z.object({
    id: uuidSchema,
    full_name: z.string(),
    email: z.string(),
    avatar_path: z.string().nullable(),
    updated_at: z.string(),
    roles: z.array(z.enum(mobileRoles)),
    unread: number,
  }),
  projects: page(project),
  project: z.object({
    project,
    sites: z.array(site),
    personnel: z.array(
      z.object({ id: uuidSchema, name: z.string(), role: z.string() }),
    ),
    warehouses: z.array(choice),
  }),
  requests: page(request),
  request: z.object({
    request,
    lines: z.array(requestLine),
    dispatches: z.array(
      z.object({
        id: uuidSchema,
        request_line_id: uuidSchema,
        remaining: number,
        dispatched: number,
        received: number,
        variance: number,
        vehicle_label: text,
        driver_name: text,
        delivery_reference: text,
      }),
    ),
    events: page(event),
  }),
  // Hardware store purchases for the selected site, newest first.
  "site-purchases": page(
    z.object({
      id: uuidSchema,
      purchase_number: z.string(),
      purchase_kind: z.enum(["inventory", "fuel", "expense"]).default("inventory"),
      vehicle_id: uuidSchema.nullable().optional(),
      expense_reversed: z.boolean().default(false),
      supplier_name: z.string(),
      receipt_number: z.string(),
      receipt_date: z.string(),
      status: z.enum(["submitted", "approved", "rejected"]),
      paid_with: z.enum(["company_cash", "own_money"]),
      total: number,
      rejection_reason: text,
      reimbursed_on: text,
      items: z.array(z.object({ name: z.string(), quantity: number, unit: z.string() })).optional(),
    }),
  ),
  // Stores and inventory materials an Engineer can choose when buying.
  "purchase-choices": z.object({
    stores: z.array(z.object({ id: uuidSchema, name: z.string() })),
    vehicles: z.array(z.object({ id: uuidSchema, name: z.string(), code: z.string() })).default([]),
    materials: z.array(z.object({ id: uuidSchema, name: z.string(), unit: z.string() })),
  }),
  materials: page(
    z.object({
      id: uuidSchema,
      name: z.string(),
      unit_id: uuidSchema,
      unit: z.string(),
      photo_path: text,
      available_quantity: number,
    }),
  ),
  "request-catalog": page(z.object({
    id: uuidSchema, code: z.string(), name: z.string(), unit_id: uuidSchema,
    unit: z.string(), photo_path: text, available_quantity: number,
    warehouses: z.array(z.object({ id: uuidSchema, name: z.string(), available_quantity: number })),
  })),
  "site-deliveries": page(z.object({ id: uuidSchema, transfer_id: uuidSchema, material_id: uuidSchema,
    name: z.string(), code: z.string(), unit: z.string(), photo_path: text, reference: z.string(), source_name: z.string(),
    dispatched: number, received: number, remaining: number, variance: number })),
  inventory: page(
    z.object({
      id: uuidSchema,
      material_id: uuidSchema,
      name: z.string(),
      code: z.string(),
      unit_id: uuidSchema,
      unit: z.string(),
      photo_path: text.optional(),
      on_hand: number,
      reserved: number,
      available: number,
    }),
  ),
  "inventory-history": page(
    z.object({
      id: uuidSchema,
      transaction_type: z.string(),
      transaction_date: z.string(),
      name: z.string(),
      quantity: number,
      unit: z.string(),
      remarks: text,
      reversed: z.boolean(),
      direction: z.enum(["In", "Out"]).optional(),
      reference: z.string().optional(),
      location_name: text.optional(),
      sources: z.array(z.object({ name: z.string(), reference: text, quantity: number })).optional(),
      request_id: uuidSchema.nullable().optional(),
      site_purchase_id: uuidSchema.nullable().optional(),
    }),
  ),
  equipment: page(
    z.object({
      id: uuidSchema,
      code: z.string(),
      name: z.string(),
      status: z.string(),
      asset_kind: z.enum(assetKinds).optional(),
      photo_path: text.optional(),
    }),
  ),
  "equipment-options": page(
    z.object({ id: uuidSchema, code: z.string(), name: z.string(), kind: z.enum(assetKinds).optional(), photo_path: text.optional() }),
  ),
  "equipment-requests": page(
    z.object({
      id: uuidSchema,
      project_id: uuidSchema,
      project_site_id: uuidSchema,
      asset_id: uuidSchema,
      asset_code: z.string(),
      asset_name: z.string(),
      asset_kind: z.enum(assetKinds).optional(),
      status: z.string(),
      needed_on: z.string(),
      expected_return_on: z.string(),
      purpose: z.string(),
      requested_by: uuidSchema,
      photo_path: text.optional(),
    }),
  ),
  "vehicle-history": page(z.object({
    id: z.string(), asset_id: uuidSchema, name: z.string(), code: z.string(),
    occurred_at: z.string(), kind: z.enum(["movement", "request", "usage", "fuel", "delivery"]),
    title: z.string(), note: z.string(), status: z.string(), reference: text,
    purchase_id: uuidSchema.nullable(), hours: number.nullable(),
  })),
  "equipment-history": page(
    z.object({
      id: uuidSchema,
      name: z.string(),
      date: z.string(),
      hours: number,
      note: z.string(),
      reversed: z.boolean(),
    }),
  ),
  workers: page(
    z.object({
      id: uuidSchema,
      employee_id: uuidSchema,
      name: z.string(),
      project_site_id: uuidSchema,
      basis: z.enum(["hourly", "daily"]).nullable(),
    }),
  ),
  attendance: page(
    z.object({
      id: uuidSchema,
      employee_id: uuidSchema,
      name: z.string(),
      project_site_id: uuidSchema,
      work_date: z.string(),
      attendance_status: z.string(),
      hours_worked: number,
      note: z.string(),
      reversed: z.boolean(),
    }),
  ),
  reports: page(report),
  report,
  "report-resources": page(
    z.object({
      resource_id: uuidSchema,
      kind: z.enum(["material", "attendance", "equipment"]),
      label: z.string(),
      quantity: number,
      unit: z.string(),
      reversed: z.boolean(),
      site_known: z.boolean(),
    }),
  ),
  notifications: page(
    z.object({
      id: uuidSchema,
      title: z.string(),
      message: z.string(),
      read_at: text,
      created_at: z.string(),
      entity_type: z.string(),
      entity_id: text,
      project_id: text,
    }),
  ),
  qr: z.object({
    entity_type: z.enum([
      "material",
      "equipment",
      "vehicle",
      "warehouse",
      "project_site",
    ]),
    entity_id: uuidSchema,
    name: z.string(),
    code: text,
    project_id: uuidSchema.nullable(),
  }),
};
export type MobileResource = keyof typeof mobileResponseSchemas;
export type MobileData<K extends MobileResource> = z.output<
  (typeof mobileResponseSchemas)[K]
>;
export type MobileQuery = z.output<typeof mobileQuerySchema>;

export const attendanceBatchSchema = z
  .object({
    projectId: uuidSchema,
    siteId: uuidSchema,
    workDate: z.iso.date(),
    entries: z
      .array(
        z
          .object({
            idempotencyKey: uuidSchema,
            assignmentId: uuidSchema,
            status: z.enum(["present", "absent"]),
            hours: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/),
            dayFraction: z.enum(["", "0.5", "1"]),
            note: z.string().trim().min(3).max(500),
          })
          .superRefine((entry, ctx) => {
            if (
              (entry.status === "absent" &&
                (Number(entry.hours) !== 0 || entry.dayFraction !== "")) ||
              (entry.status === "present" &&
                (Number(entry.hours) <= 0 || Number(entry.hours) > 24))
            )
              ctx.addIssue({
                code: "custom",
                path: ["hours"],
                message: "Review the worker's attendance and hours.",
              });
          }),
      )
      .min(1)
      .max(100),
  })
  .refine(
    (value) =>
      new Set(value.entries.map((entry) => entry.assignmentId)).size ===
      value.entries.length,
    { path: ["entries"], message: "Select each worker only once." },
  );
export const idempotentEquipmentRequestSchema = z.object({
  idempotencyKey: uuidSchema,
  request: z.object({ ...equipmentRequestInputSchema.shape, neededOn: z.iso.date().optional(), expectedReturnOn: z.iso.date().optional() }).refine((i) => Boolean(i.neededOn) === Boolean(i.expectedReturnOn), { message: "Provide both dates or omit both." }).refine((i) => !i.neededOn || !i.expectedReturnOn || i.expectedReturnOn >= i.neededOn, { path: ["expectedReturnOn"], message: "Return date must be on or after the needed date" }),
});
const command = <A extends string, T extends z.ZodType>(action: A, input: T) =>
  z.object({ action: z.literal(action), input });
export const mobileActionCommandSchema = z.discriminatedUnion("action", [
  command("request-materials", z.object({ ...submitMaterialRequestSchema.shape, warehouseId: uuidSchema.optional(), requiredDate: z.iso.date().optional() }).refine((i) => new Set(i.lines.map((l) => l.materialId)).size === i.lines.length, { path: ["lines"], message: "Each material may appear only once." }).refine((i) => Boolean(i.warehouseId) === Boolean(i.requiredDate), { message: "Provide both warehouse and date, or let Admin assign them." })),
  command("report-missing-material", materialSourcingSchema.extend({ warehouseId: uuidSchema.optional(), neededOn: z.iso.date().optional() }).refine((i) => Boolean(i.warehouseId) === Boolean(i.neededOn), { message: "Provide both warehouse and date, or let Admin assign them." })),
  command("decide-materials", decideMaterialRequestSchema),
  command("receive-site-transfer", z.object({ idempotencyKey: uuidSchema, projectId: uuidSchema, siteId: uuidSchema,
    transferItemId: uuidSchema, quantity: siteConsumptionInputSchema.shape.quantity,
    qualityNote: z.string().trim().max(500).optional() }).refine((i) => !i.qualityNote || i.qualityNote.length >= 3, { path: ["qualityNote"], message: "Enter a note of at least three characters" })),
  command("receive-materials", receiveRequestWithInspectionSchema),
  command("cancel-materials", cancelMaterialRequestSchema),
  command("consume-materials", siteConsumptionInputSchema),
  command("request-equipment", idempotentEquipmentRequestSchema),
  command("record-equipment", equipmentUsageSchema),
  command("record-attendance", attendanceBatchSchema),
  command("save-report", dailyReportInputSchema),
  command("review-report", dailyReportReviewSchema),
  command("correct-report", z.object({ reportId: uuidSchema })),
  command("record-progress", projectProgressInputSchema),
  command(
    "link-resource",
    z.object({
      reportId: uuidSchema,
      resourceId: uuidSchema,
      kind: z.enum(["material", "attendance", "equipment"]),
      detach: z.boolean().default(false),
    }),
  ),
  command("read-notification", z.object({ id: uuidSchema, read: z.boolean() })),
  command("read-all-notifications", z.object({ read: z.boolean() })),
]);
export type MobileActionCommand = z.output<typeof mobileActionCommandSchema>;
// Server compatibility retains receipt commands used by already installed builds.
export const mobileCommandSchema = z.discriminatedUnion("action", [
  ...mobileActionCommandSchema.options,
  command("submit-site-purchase", submitSitePurchaseSchema),
  command("submit-mobile-site-purchase", mobileSitePurchaseSchema),
  command("submit-vehicle-fuel", vehicleFuelReceiptSchema),
  command("submit-receipt-expense", siteReceiptExpenseSchema),
]);
// Current app receipt inputs omit retired cash-source and expense-only forms.
export const mobileReceiptCommandSchema = z.discriminatedUnion("action", [
  command("submit-mobile-site-purchase", mobileSitePurchaseSchema.strict()),
  command("submit-vehicle-fuel", vehicleFuelReceiptSchema.omit({ paidWith: true, notes: true }).strict()),
]);
export type MobileReceiptCommand = z.output<typeof mobileReceiptCommandSchema>;
export type MobileCommand = z.output<typeof mobileCommandSchema>;
export const mobileCommandResultSchema = z.object({
  id: z.string().optional(),
  ids: z.array(uuidSchema).optional(),
  message: z.string(),
});
export type MobileCommandResult = z.output<typeof mobileCommandResultSchema>;

export function mobileAccess(
  roles: readonly string[],
  active: boolean,
  onboarding: boolean,
) {
  return (
    active &&
    !onboarding &&
    !roles.includes("admin") &&
    roles.some((role) =>
      mobileRoles.includes(role as (typeof mobileRoles)[number]),
    )
  );
}
