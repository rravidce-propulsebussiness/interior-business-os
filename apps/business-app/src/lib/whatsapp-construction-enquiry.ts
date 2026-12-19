import 'server-only';

import type { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { renderConstructionGuidePdf } from '@business-os/shared/pdf';
import { getLeadBrochure } from './meta-lead-brochure-storage';
import { areaProjectSize, packageLines } from './meta-lead-fields';
import {
  getConnection,
  graphRequest,
  uploadWhatsAppPdf,
} from './whatsapp-cloud';

type Database = ReturnType<typeof createOwnerProvisioningDatabase>;
type Sender = { id: string; organization_id: string };
type Input = { waId: string; messageId: string; text: string };
type PackageRate = { name: string; rate_per_sqft: number };
type Estimate = {
  step: 'estimate';
  location: string;
  plot_sqft: number;
  built_up_sqft: number;
  floors: number;
  same_each_floor: boolean;
  company_name: string;
  packages: PackageRate[];
};
type Prompt = {
  step: 'floors' | 'floors_manual' | 'plot' | 'location' | 'built_up';
  plot_sqft?: number;
};
type Reply = ((Estimate | Prompt) & { delivered?: number }) | { handled: true };

function floorLabel(floors: number) {
  return floors === 1 ? 'Ground only' : `G+${floors - 1}`;
}

const asText = (body: string) => ({
  body,
  payload: { type: 'text', text: { preview_url: false, body } },
});

function servicePrompt(reply: Prompt) {
  if (reply.step === 'floors') {
    const body =
      'How many floors are you planning, including the ground floor? Choose below, or type G+1, G+2, or the total number of floors.';
    const rows = Array.from({ length: 7 }, (_, index) => ({
      id: `construction:floors:${index + 1}`,
      title: floorLabel(index + 1),
    }));
    rows.push({ id: 'construction:floors:other', title: 'Other floor count' });
    return {
      body,
      payload: {
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: body },
          action: {
            button: 'Choose floors',
            sections: [{ title: 'Floors', rows }],
          },
        },
      },
    };
  }
  if (reply.step === 'floors_manual')
    return asText(
      'Type the number of floors including ground, or a floor plan such as G+7.',
    );
  if (reply.step === 'plot')
    return asText(
      'What is the plot size? Type dimensions in feet, such as 40 × 70, or the plot area, such as 2,800 sq ft or 300 sq yd.',
    );
  if (reply.step === 'location')
    return asText(
      'Where is the site? Type the locality and city, for example, Gachibowli, Hyderabad.',
    );

  const body = `What built-up area should we price? Your plot is ${areaProjectSize(reply.plot_sqft ?? 0)}. Enter the total across all floors, such as 6,000 sq ft, or the built-up dimensions of one floor, such as 30 × 50, if all floors are equal. Tap below only if every floor uses the whole plot.`;
  return {
    body,
    payload: {
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body },
        action: {
          buttons: [
            {
              type: 'reply',
              reply: {
                id: 'construction:built_up:plot',
                title: 'Use full plot area',
              },
            },
          ],
        },
      },
    },
  };
}

export function constructionEstimateMessage(reply: Estimate) {
  const total = areaProjectSize(reply.built_up_sqft);
  const breakdown =
    reply.same_each_floor && reply.floors > 1
      ? `${areaProjectSize(reply.built_up_sqft / reply.floors)} per floor × ${reply.floors} floors = ${total}`
      : total;
  const rates = packageLines(reply.packages, total);
  return [
    'Approximate construction cost',
    `Site: ${reply.location}\nFloors: ${floorLabel(reply.floors)}\nPlot area: ${areaProjectSize(reply.plot_sqft)}\nBuilt-up area: ${breakdown}`,
    rates.length
      ? rates.join('\n')
      : 'Our team will confirm the rate after reviewing the site and scope.',
    'Final pricing depends on measurements, specifications and site conditions. Reply here if you’d like our team to call.',
  ].join('\n\n');
}

export async function handleConstructionEnquiry(
  database: Database,
  sender: Sender,
  input: Input,
) {
  const args = {
    p_organization_id: sender.organization_id,
    p_connection_id: sender.id,
    p_message_id: input.messageId,
    p_wa_id: input.waId,
    p_text: input.text.slice(0, 4000),
  };
  const claimed = await database.rpc('whatsapp_construction_enquiry', args);
  if (claimed.error) throw new Error('WHATSAPP_CONSTRUCTION_ENQUIRY_FAILED');
  const reply = claimed.data as Reply | null;
  if (!reply) return false;
  if ('handled' in reply) return true;

  try {
    const connection = await getConnection(sender.organization_id, sender.id);
    const send = async (
      payload: Record<string, unknown>,
      body: string,
      checkpoint: number,
    ) => {
      const response = await graphRequest<{
        messages?: Array<{ id?: string }>;
      }>(`${connection.phone_number_id}/messages`, connection.accessToken, {
        method: 'POST',
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: input.waId,
          ...payload,
        }),
      });
      const providerId = response.messages?.[0]?.id;
      if (!providerId) throw new Error('META_MESSAGE_ID_MISSING');
      const saved = await database.rpc('whatsapp_construction_enquiry', {
        ...args,
        p_checkpoint: checkpoint,
      });
      if (saved.error)
        throw new Error('WHATSAPP_CONSTRUCTION_CHECKPOINT_FAILED');
      await database.rpc('whatsapp_message_log_outbound', {
        p_organization_id: sender.organization_id,
        p_connection_id: sender.id,
        p_to: input.waId,
        p_provider_id: providerId,
        p_body: body,
        p_type: String(payload.type),
      });
    };

    if (reply.step !== 'estimate') {
      const prompt = servicePrompt(reply);
      await send(prompt.payload, prompt.body, 1);
      return true;
    }

    if (!reply.delivered) {
      const message = asText(constructionEstimateMessage(reply));
      await send(message.payload, message.body, 1);
    }
    const brochure =
      (await getLeadBrochure(
        database,
        sender.organization_id,
        'construction',
      )) ??
      new Blob(
        [
          Uint8Array.from(
            await renderConstructionGuidePdf({
              companyName: reply.company_name,
              packages: reply.packages,
            }),
          ),
        ],
        { type: 'application/pdf' },
      );
    const filename = 'Construction brochure.pdf';
    const mediaId = await uploadWhatsAppPdf(connection, brochure, filename);
    await send(
      {
        type: 'document',
        document: { id: mediaId, filename, caption: 'Construction brochure' },
      },
      `[[WA_MEDIA:${mediaId}:document]]\n${filename}`,
      2,
    );
    return true;
  } catch (error) {
    // Release the claim so Meta's webhook retry can resume at the last send.
    await database.rpc('whatsapp_construction_enquiry', {
      ...args,
      p_checkpoint: -1,
    });
    throw error;
  }
}
