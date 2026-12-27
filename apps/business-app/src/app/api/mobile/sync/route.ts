import {
  deliverMobileCommand,
  mobileCommands,
} from '../../../../lib/mobile-commands';
import {
  projectAddressFields,
  projectPatch,
} from '../../../../lib/mobile-address';
import { createQuotationRepository } from '@business-os/database/quotations';
import { quotationCommandSchema } from '@business-os/core/commercial';
import {
  invoiceFields,
  invoiceUpdate,
  invoiceLineColumns,
  cutlistFields,
  updateCutlist,
} from '../../../../lib/mobile-documents';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { canAccess } from '@business-os/auth';
import { DomainError } from '@business-os/shared';
import { ownerWorkspaceNavigation } from '../../../dashboard/owner-workspace-navigation';
import {
  privateHeaders as headers,
  validSameOrigin,
} from '@/lib/whatsapp-cloud';
import {
  editors,
  template,
  sameFields,
  websiteDraft,
  type Entity,
} from '../../../../lib/mobile-fields';
import { z } from 'zod';

const input = z
  .object({
    scope: z.string().max(100),
    kind: z.string().max(64),
    id: z.string().uuid(),
    section: z.string().max(80),
    version: z.number().int().nonnegative(),
    fields: z.record(z.string(), z.string().max(300000)),
  })
  .strict()
  .superRefine((value, context) => {
    for (const [key, field] of Object.entries(value.fields)) {
      if (
        field.length > 10000 &&
        !(value.kind === 'cmd_quote' && key === 'payload')
      )
        context.addIssue({
          code: 'custom',
          path: ['fields', key],
          message: 'Field exceeds its save limit.',
        });
    }
  });
const reply = (status: number) =>
  Response.json({ saved: status === 200 }, { status, headers });
function failure(code: string) {
  if (code === '40001' || code === '23505') return reply(409);
  if (code === '42501') return reply(403);
  if (code.startsWith('22') || code.startsWith('23') || code === 'P0001')
    return reply(422);
  return reply(503);
}
export async function POST(request: Request) {
  try {
    if (!validSameOrigin(request)) return reply(403);
    const raw = await request.text();
    if (raw.length > 640000) return reply(413);
    const parsed = input.safeParse(JSON.parse(raw));
    if (!parsed.success) return reply(400);
    const { scope, section, id, version, kind, fields } = parsed.data;
    if (kind !== 'cmd_quote' && raw.length > 120000) return reply(413);
    const context = await activeOrganization();
    if (!context || scope !== context.userId + ':' + context.organizationId)
      return reply(403);
    const org = context.organizationId;
    const menu = ownerWorkspaceNavigation(context);
    if (
      !menu.some(
        (m) =>
          m.label === section || m.children?.some((c) => c.label === section),
      )
    )
      return reply(403);
    if (kind.startsWith('cmd_')) {
      const labels = new Set(menu.map((item) => item.label));
      if (version !== 0 || mobileCommands(context, labels)[kind] !== section)
        return reply(403);
      if (kind === 'cmd_clone_quote') {
        if (!fields.payload || Object.keys(fields).length !== 1)
          return reply(400);
        const source = z
          .object({
            version: z.number().int().positive(),
            quotationId: z.uuid(),
          })
          .strict()
          .safeParse(JSON.parse(fields.payload));
        if (!source.success) return reply(422);
        const { client } = await serverServices();
        const revision = await client
          .from('quotation_revisions')
          .select('id,status,version,quotation_id')
          .eq('organization_id', org)
          .eq('id', id)
          .maybeSingle();
        if (revision.error) return failure(revision.error.code);
        if (
          !revision.data ||
          revision.data.quotation_id !== source.data.quotationId
        )
          return reply(403);
        if (
          revision.data.version !== source.data.version ||
          revision.data.status !== 'issued'
        )
          return reply(409);
        const root = await client
          .from('quotations')
          .select('current_revision_id')
          .eq('organization_id', org)
          .eq('id', source.data.quotationId)
          .maybeSingle();
        if (root.error) return failure(root.error.code);
        if (root.data?.current_revision_id !== id) return reply(409);
        const command = quotationCommandSchema.parse({
          action: 'clone',
          revision_id: id,
          version: source.data.version,
        });
        const created = await createQuotationRepository(client).commit(
          org,
          command,
        );
        return reply(
          created !== id && z.uuid().safeParse(created).success ? 200 : 409,
        );
      }
      if (kind === 'cmd_quote') {
        if (!fields.payload || Object.keys(fields).length !== 1)
          return reply(400);
        const value = z
          .object({
            version: z.number().int().positive(),
            conditions: z.record(z.string(), z.unknown()),
          })
          .strict()
          .safeParse(JSON.parse(fields.payload));
        if (!value.success) return reply(422);
        // Reuse the website's conditions validator and versioned commit in
        // this request's authenticated context. No external request is made.
        const { POST: save } =
          await import('../../../dashboard/quotations/[id]/conditions/route');
        const headers = new Headers(request.headers);
        headers.delete('content-length');
        headers.set('x-mobile-revision', String(value.data.version));
        const result = await save(
          new Request(request.url, {
            method: 'POST',
            headers,
            body: JSON.stringify(value.data.conditions),
          }),
          { params: Promise.resolve({ id }) },
        );
        return reply(result.status === 404 ? 403 : result.status);
      }
      return reply((await deliverMobileCommand(kind, id, fields)) ? 200 : 422);
    }
    const { client } = await serverServices();
    if (kind === 'draft') {
      const keys = template(section);
      if (
        !fields[keys[0]!]?.trim() ||
        Object.keys(fields).length !== keys.length ||
        keys.some((k) => typeof fields[k] !== 'string')
      )
        return reply(422);
      const table = client.from('mobile_workspace_drafts');
      const existing = await table
        .select('fields,version')
        .eq('organization_id', org)
        .eq('user_id', context.userId)
        .eq('module', section)
        .eq('id', id)
        .maybeSingle();
      if (existing.error) return failure(existing.error.code);
      if (existing.data && sameFields(existing.data.fields, fields))
        return reply(200);
      if ((existing.data?.version ?? 0) !== version) return reply(409);
      const write =
        version === 0
          ? table.insert({
              organization_id: org,
              user_id: context.userId,
              module: section,
              id,
              fields,
            })
          : table
              .update({
                fields,
                version: version + 1,
                updated_at: new Date().toISOString(),
              })
              .eq('organization_id', org)
              .eq('user_id', context.userId)
              .eq('module', section)
              .eq('id', id)
              .eq('version', version);
      const result = await write.select('version').maybeSingle();
      return result.error
        ? failure(result.error.code)
        : reply(result.data ? 200 : 409);
    }
    if (!Object.hasOwn(editors, kind) || !version) return reply(400);
    const entity = kind as Entity;
    const spec = editors[entity];
    if (
      spec.section !== section ||
      !canAccess(context, {
        organizationId: org,
        permission: spec.permission,
        moduleKey: spec.moduleKey,
      })
    )
      return reply(403);
    const valid = spec.schema.safeParse(fields);
    if (!valid.success) return reply(422);
    const changes: Record<string, string> = Object.fromEntries(
      Object.entries(valid.data).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
    if (entity === 'quotation_revisions') {
      const read = await client
        .from(entity)
        .select(
          'id,version,status,valid_until,customer_notes,internal_notes,terms,discount',
        )
        .eq('organization_id', org)
        .eq('id', id)
        .maybeSingle();
      if (read.error) return failure(read.error.code);
      const revision = read.data;
      if (!revision || revision.status !== 'draft') return reply(403);
      if (sameFields(revision, changes)) return reply(200);
      if (revision.version !== version) return reply(409);
      const command = quotationCommandSchema.safeParse({
        action: 'edit_revision',
        revision_id: id,
        version,
        terms: revision.terms,
        discount: revision.discount,
        ...changes,
      });
      if (!command.success) return reply(422);
      const result = await createQuotationRepository(client).commit(
        org,
        command.data,
      );
      return reply(result === id ? 200 : 409);
    }
    if (entity === 'invoices') {
      if (
        !canAccess(context, {
          organizationId: org,
          permission: 'invoice.create',
          moduleKey: 'billing',
        })
      )
        return reply(403);
      const read = await client
        .from(entity)
        .select(
          'id,contract_id,status,version,invoice_type,issue_date,due_date,tax_mode,tax_application,tax_code_id,place_of_supply,billing_state,notes,terms',
        )
        .eq('organization_id', org)
        .eq('id', id)
        .maybeSingle();
      if (read.error) return failure(read.error.code);
      const invoice = read.data;
      if (!invoice || invoice.status !== 'draft') return reply(403);
      const items = await client
        .from('invoice_items')
        .select(invoiceLineColumns)
        .eq('organization_id', org)
        .eq('invoice_id', id)
        .order('sort_order')
        .limit(201);
      if (items.error) return failure(items.error.code);
      const payload = invoiceUpdate(invoice, items.data, changes);
      if (!payload) return reply(422);
      if (sameFields(invoiceFields(invoice, items.data), changes))
        return reply(200);
      if (invoice.version !== version) return reply(409);
      const result = await client.rpc('invoice_save', {
        p_organization_id: org,
        p_contract_id: invoice.contract_id,
        p_input: payload,
      });
      return result.error
        ? failure(result.error.code)
        : reply(result.data === id ? 200 : 409);
    }
    if (entity === 'websites') {
      const read = await client.rpc('website_read', {
        p_organization_id: org,
        p_website_id: id,
      });
      if (read.error) return failure(read.error.code);
      const website = websiteDraft(read.data);
      if (!website) return reply(403);
      if (sameFields(website.settings, changes)) return reply(200);
      if (website.version !== version) return reply(409);
      const result = await client.rpc('website_save', {
        p_organization_id: org,
        p_website_id: id,
        p_version: version,
        p_section: 'settings',
        p_value: JSON.parse(
          JSON.stringify({ ...website.settings, ...changes }),
        ),
      });
      return result.error
        ? failure(result.error.code)
        : reply(result.data === version + 1 ? 200 : 409);
    }
    const selection =
      (entity === 'interior_cutlist_projects'
        ? 'title'
        : entity === 'projects'
          ? 'name,notes,site_address'
          : Object.keys(changes).join(',')) +
      ',version' +
      (entity === 'leads'
        ? ',lifecycle'
        : entity === 'projects'
          ? ',removed_from_workspace'
          : entity === 'construction_boq_documents'
            ? ',status'
            : entity === 'interior_cutlist_projects'
              ? ',document'
              : '');
    const current = await client
      .from(entity)
      .select(selection)
      .eq('organization_id', org)
      .eq('id', id)
      .maybeSingle();
    if (current.error) return failure(current.error.code);
    const row = current.data as unknown as Record<string, unknown> | null;
    if (
      !row ||
      row.removed_from_workspace ||
      row.lifecycle === 'archived' ||
      (entity === 'construction_boq_documents' && row.status !== 'draft')
    )
      return reply(403);
    const cut =
      entity === 'interior_cutlist_projects'
        ? updateCutlist(row.document, changes)
        : null;
    if (entity === 'interior_cutlist_projects' && !cut) return reply(422);
    const previous =
      entity === 'interior_cutlist_projects'
        ? cutlistFields(String(row.title), row.document)
        : entity === 'organization_quotation_settings'
          ? { ...row, validity_days: String(row.validity_days) }
          : entity === 'projects'
            ? { ...row, ...projectAddressFields(row.site_address) }
            : row;
    if (sameFields(previous, changes)) return reply(200);
    if (row.version !== version) return reply(409);
    if (
      entity === 'construction_boq_documents' ||
      entity === 'interior_cutlist_projects'
    ) {
      const title = changes.title!;
      const result =
        entity === 'construction_boq_documents'
          ? await client
              .from(entity)
              .update({ title, version: version + 1 })
              .eq('id', id)
              .eq('organization_id', org)
              .eq('status', 'draft')
              .eq('version', version)
              .select('id')
              .maybeSingle()
          : await client
              .from(entity)
              .update({
                title,
                document: JSON.parse(JSON.stringify(cut)),
                version: version + 1,
              })
              .eq('id', id)
              .eq('organization_id', org)
              .eq('version', version)
              .select('id')
              .maybeSingle();
      return result.error
        ? failure(result.error.code)
        : reply(result.data ? 200 : 409);
    }
    const patch =
      entity === 'projects'
        ? projectPatch(row, changes)
        : Object.fromEntries(
            Object.entries(changes).filter(([k, v]) => (row[k] ?? '') !== v),
          );
    const result = await client.rpc(
      entity === 'leads'
        ? 'crm_save'
        : [
              'projects',
              'customers',
              'customer_contacts',
              'project_areas',
              'organization_quotation_settings',
            ].includes(entity)
          ? 'save_commercial_entity'
          : 'operations_save',
      {
        p_organization_id: org,
        p_entity: entity,
        p_input: { ...patch, id, version },
      },
    );
    return result.error
      ? failure(result.error.code)
      : reply(result.data === id ? 200 : 409);
  } catch (e) {
    if (e instanceof DomainError && e.code === 'CONFLICT') return reply(409);
    if (e instanceof DomainError && e.code === 'VALIDATION_FAILED')
      return reply(422);
    return reply(
      e instanceof SyntaxError
        ? 400
        : e instanceof DomainError
          ? e.code === 'UNAUTHENTICATED'
            ? 401
            : 403
          : 503,
    );
  }
}

export async function GET() {
  try {
    const context = await activeOrganization();
    if (!context) return reply(403);
    return Response.json(
      { scope: context.userId + ':' + context.organizationId },
      { headers },
    );
  } catch (error) {
    return reply(error instanceof DomainError ? 401 : 503);
  }
}
