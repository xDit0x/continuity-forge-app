import api, { route } from '@forge/api';

/**
 * Lists the Jira projects the current user can browse.
 *
 * Used by the "Who's critical" view so the user picks a project from a list
 * instead of typing its key.
 *
 * @returns {Promise<{ key: string, name: string }[]>} Projects, at most 50.
 */
export const listProjects = async () => {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/search?maxResults=50&orderBy=name`, {
      headers: { Accept: 'application/json', 'Accept-Language': 'en' },
    });

  if (!response.ok) {
    console.error(`[projects] project search failed with status ${response.status}`);
    throw new Error(`Could not list Jira projects (HTTP ${response.status}).`);
  }

  const page = await response.json();
  return (page.values ?? []).map((project) => ({
    key: project.key,
    name: project.name ?? project.key,
  }));
};
