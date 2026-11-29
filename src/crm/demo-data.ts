import type { FieldValue } from "../change.js";
import type { CrmRecord } from "./connector.js";

/**
 * Made-up records for tests and demos, using HubSpot's field names. Emails use the reserved
 * `example` domain and phone numbers use the fictional 555-01xx range.
 *
 * Returns fresh copies on every call, so one test can't affect another.
 */
export function demoRecords(): CrmRecord[] {
  return [
    record("companies", "201", {
      name: "Acme Corp",
      domain: "acme.example",
      industry: "Manufacturing",
      city: "Austin",
      phone: "+1 512 555 0101",
    }),
    record("companies", "202", {
      name: "Bluepeak Logistics",
      domain: "bluepeak.example",
      industry: "Logistics",
      city: "Denver",
      phone: "+1 303 555 0102",
    }),
    record("companies", "203", {
      name: "Orbitline Software",
      domain: "orbitline.example",
      industry: "Software",
      city: "Seattle",
      phone: "+1 206 555 0103",
    }),

    record("contacts", "101", {
      firstname: "Maya",
      lastname: "Chen",
      email: "maya.chen@acme.example",
      jobtitle: "VP Operations",
      lifecyclestage: "customer",
      phone: null,
    }),
    record("contacts", "102", {
      firstname: "Daniel",
      lastname: "Okafor",
      email: "daniel.okafor@bluepeak.example",
      jobtitle: "Head of Procurement",
      lifecyclestage: "opportunity",
      phone: null,
    }),
    record("contacts", "103", {
      firstname: "Sofia",
      lastname: "Ramirez",
      email: "sofia.ramirez@orbitline.example",
      jobtitle: "CTO",
      lifecyclestage: "lead",
      phone: null,
    }),
    record("contacts", "104", {
      firstname: "Liam",
      lastname: "Walsh",
      email: "liam.walsh@acme.example",
      jobtitle: "Procurement Manager",
      lifecyclestage: "customer",
      phone: null,
    }),

    record("deals", "301", {
      dealname: "Acme Corp — renewal",
      amount: "20000",
      dealstage: "contractsent",
      closedate: "2026-12-15",
      pipeline: "default",
      description: null,
    }),
    record("deals", "302", {
      dealname: "Bluepeak — fleet tracking pilot",
      amount: "8500",
      dealstage: "presentationscheduled",
      closedate: "2027-01-31",
      pipeline: "default",
      description: null,
    }),
    record("deals", "303", {
      dealname: "Orbitline — annual plan",
      amount: "36000",
      dealstage: "qualifiedtobuy",
      closedate: "2027-02-28",
      pipeline: "default",
      description: null,
    }),
    record("deals", "304", {
      dealname: "Acme Corp — warehouse expansion",
      amount: "12000",
      dealstage: "closedlost",
      closedate: "2026-10-01",
      pipeline: "default",
      description: null,
    }),
  ];
}

function record(object: string, id: string, fields: Record<string, FieldValue>): CrmRecord {
  return { object, id, fields };
}
