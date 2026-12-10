export type CallPermissionTemplate = {
  id?: string;
  name: string;
  language: string;
  status?: string;
  category?: string;
  components?: Array<{ type?: string; text?: string }>;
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
