import {
  defaultComponents,
  type EntryMeta,
  type PathsContext,
  type PreparedEntry,
  type StaticPropsContext,
} from '@takazudo/zfb/content';
import { AppShell } from '../../components/app-shell';

interface ProseFrontmatter {
  title: string;
  lang?: string;
}

export async function paths({ content }: PathsContext) {
  const entries = await content.list<'prose', ProseFrontmatter>('prose');
  return entries.map((entry) => ({
    params: { slug: entry.id },
    props: { entry },
  }));
}

export async function getStaticProps({ content, props }: StaticPropsContext) {
  const { entry } = props as { entry: EntryMeta<ProseFrontmatter> };
  return { props: { prepared: await content.prepare<ProseFrontmatter>(entry.ref) } };
}

export default function ProsePage({ prepared }: { prepared: PreparedEntry<ProseFrontmatter> }) {
  const Content = prepared.Content;
  const path = `/prose/${prepared.meta.id}/`;

  return (
    <AppShell
      title={`${prepared.meta.data.title} — zdtp wind`}
      activePath={path}
      lang={prepared.meta.data.lang}
    >
      <article class="zfb-prose">
        <Content components={{ ...defaultComponents }} />
      </article>
    </AppShell>
  );
}
