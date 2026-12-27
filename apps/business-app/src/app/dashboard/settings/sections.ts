import type { SettingSection } from './settings-home';
export function settingsSections(
  has: (permission: string, moduleKey?: string) => boolean,
) {
  const canBrand = has('settings.manage', 'quotation');
  const canBilling = has('billing.manage');
  const canTeam = has('team.view') || has('role.view');
  const canViewInvoice = canBilling || has('billing.view');
  const sections: SettingSection[] = [
    {
      id: 'business',
      title: 'Business & Company',
      description:
        'Manage your company profile, branding and compliance details.',
      icon: 'company',
      cards: [
        {
          id: 'company',
          title: 'Company Details',
          description:
            'Basic information, address, contact details and bank details',
          icon: 'company',
          tone: 'orange',
          href: '/dashboard/settings?tab=company',
        },
        ...(canBrand
          ? ([
              {
                id: 'branding',
                title: 'Branding',
                description: 'Logo, colour theme and document appearance',
                icon: 'branding',
                tone: 'rose',
                href: '/dashboard/settings?tab=branding#brand-identity',
              },
            ] as const)
          : []),
        ...(canViewInvoice
          ? ([
              {
                id: 'invoice',
                title: 'Invoice & GST',
                description:
                  'GST details, invoice settings, numbering and payment terms',
                icon: 'invoice',
                tone: 'purple',
                href: '/dashboard/settings?tab=invoice',
              },
            ] as const)
          : []),
      ],
    },
    {
      id: 'construction',
      title: 'Project & Construction',
      description:
        'Set up construction templates, payment stages and site workflows.',
      icon: 'preferences',
      cards: [
        {
          id: 'payments',
          title: 'Project Workflow',
          description:
            'Payment milestones, ordered work, site checks, work guides and QC videos',
          icon: 'payments',
          tone: 'orange',
          href: '/dashboard/settings?tab=payments#company-payment-stages',
        },
        ...(canBrand
          ? ([
              {
                id: 'quote-settings',
                title: 'Quote Settings',
                description: 'Terms, conditions and quotation preferences',
                icon: 'quote',
                tone: 'green',
                href: '/dashboard/settings?tab=branding#quotation-template-settings',
              },
            ] as const)
          : []),
      ],
    },
    {
      id: 'people',
      title: 'People & Access',
      description: 'Manage your team, client communication and permissions.',
      icon: 'team',
      cards: [
        ...(canTeam
          ? ([
              {
                id: 'team',
                title: 'Team & Permissions',
                description: 'Team members, roles and access control',
                icon: 'team',
                tone: 'purple',
                href: '/dashboard/settings?tab=team',
              },
            ] as const)
          : []),
        ...(has('project.view', 'projects')
          ? ([
              {
                id: 'clients',
                title: 'Client Portal',
                description:
                  'Client access, sharing and communication by project',
                icon: 'client',
                tone: 'mint',
                href: '/dashboard/projects',
              },
            ] as const)
          : []),
        ...(has('notification.manage_preferences')
          ? ([
              {
                id: 'notifications',
                title: 'Notifications',
                description: 'Email, SMS and in-app notification preferences',
                icon: 'notifications',
                tone: 'rose',
                href: '/dashboard/notifications/preferences',
              },
            ] as const)
          : []),
      ],
    },
    {
      id: 'documents',
      title: 'Documents & Templates',
      description: 'Manage document templates, reports and file settings.',
      icon: 'documents',
      cards: [
        {
          id: 'doc-templates',
          title: 'Document Templates',
          description: 'Agreements, BOQs, checklists and other documents',
          icon: 'documents',
          tone: 'blue',
          href: '/dashboard/settings?tab=documents',
        },
        {
          id: 'storage',
          title: 'File Storage',
          description: 'Document folders, naming and upload settings',
          icon: 'storage',
          tone: 'purple',
        },
        ...(has('report.view') || has('billing.view')
          ? ([
              {
                id: 'reports',
                title: 'Reports & Exports',
                description:
                  'Download formats, report content and export options',
                icon: 'reports',
                tone: 'amber',
                href: '/dashboard/reports',
              },
            ] as const)
          : []),
      ],
    },
    {
      id: 'system',
      title: 'System & Preferences',
      description: 'General application settings and customisation.',
      icon: 'preferences',
      cards: [
        {
          id: 'preferences',
          title: 'Preferences',
          description: 'Language, date format, units and other preferences',
          icon: 'preferences',
          tone: 'rose',
          href: '/dashboard/settings?tab=preferences',
        },
        ...(has('automation.manage')
          ? ([
              {
                id: 'integrations',
                title: 'Integrations',
                description:
                  'Automations, communication and service connections',
                icon: 'integrations',
                tone: 'blue',
                href: '/dashboard/automations/settings',
              },
            ] as const)
          : []),
        {
          id: 'backups',
          title: 'Data & Backup',
          description: 'Data export, backup and restore',
          icon: 'backup',
          tone: 'amber',
        },
        {
          id: 'subscription',
          title: 'Subscription & Billing',
          description: 'Business OS plan details and billing',
          icon: 'subscription',
          tone: 'purple',
          href: '/dashboard/billing',
        },
        {
          id: 'activity',
          title: 'Activity Log',
          description: 'Recent account activity and configuration changes',
          icon: 'activity',
          tone: 'orange',
        },
      ],
    },
  ];

  return sections;
}
