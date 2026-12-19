export type CallPermissionTemplate = {
  id?: string;
  name: string;
  language: string;
  status?: string;
  category?: string;
  components?: Array<{ type?: string; text?: string; format?: string }>;
};

export function isApprovedCallPermissionTemplate(
  template: CallPermissionTemplate,
) {
  return (
    template.status?.toUpperCase() === 'APPROVED' &&
    template.components?.some(
      (component) =>
        component.type?.toUpperCase() === 'CALL_PERMISSION_REQUEST',
    ) === true
  );
}

/** Automatic requests must not guess variable values or media attachments. */
export function isFixedCallPermissionTemplate(
  template: CallPermissionTemplate,
) {
  return (
    isApprovedCallPermissionTemplate(template) &&
    template.components?.every((component) => {
      const type = component.type?.toUpperCase();
      if (
        !type ||
        !['HEADER', 'BODY', 'FOOTER', 'CALL_PERMISSION_REQUEST'].includes(type)
      )
        return false;
      if (component.text && /\{\{[^}]*\}\}/.test(component.text)) return false;
      return (
        type !== 'HEADER' ||
        !component.format ||
        component.format.toUpperCase() === 'TEXT'
      );
    }) === true
  );
}

export function selectCallPermissionTemplate(
  templates: CallPermissionTemplate[],
  preferred?: { name?: string; language?: string },
) {
  const available = templates.filter(isFixedCallPermissionTemplate);
  if (preferred?.name || preferred?.language) {
    return (
      available.find(
        (item) =>
          item.name === preferred.name && item.language === preferred.language,
      ) ?? null
    );
  }
  const standard = available.find(
    (item) =>
      item.name === 'call_permission_request' && item.language === 'en_US',
  );
  return standard ?? (available.length === 1 ? available[0]! : null);
}

export function callPermissionMessage({
  waId,
  windowOpen,
  template,
}: {
  waId: string;
  windowOpen: boolean;
  template?: Pick<CallPermissionTemplate, 'name' | 'language'> | null;
}) {
  if (windowOpen) {
    return {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: waId,
      type: 'interactive',
      interactive: {
        type: 'call_permission_request',
        action: { name: 'call_permission_request' },
        body: {
          text: 'May our team call you on WhatsApp to discuss your enquiry?',
        },
      },
    };
  }
  if (!template) return null;
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: waId,
    type: 'template',
    template: {
      name: template.name,
      language: { code: template.language },
    },
  };
}

export function sipCallingPayload({
  hostname,
  port,
  requestUriUserParams,
}: {
  hostname: string;
  port: number;
  requestUriUserParams?: Record<string, string>;
}) {
  return {
    calling: {
      status: 'ENABLED',
      sip: {
        status: 'ENABLED',
        webhook_delivery: 'ENABLED',
        servers: [
          {
            hostname,
            port,
            ...(requestUriUserParams &&
            Object.keys(requestUriUserParams).length > 0
              ? { request_uri_user_params: requestUriUserParams }
              : {}),
          },
        ],
      },
      audio: { additional_codecs: ['PCMA', 'PCMU'] },
    },
  };
}

export function disableSipPayload() {
  return { calling: { sip: { status: 'DISABLED' } } };
}
