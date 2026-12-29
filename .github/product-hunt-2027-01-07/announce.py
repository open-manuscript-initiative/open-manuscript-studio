"""Branch-only one-off announcements. A setup push only checks the category."""
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

ROOT = Path('.github/product-hunt-2027-01-07')
REPO = 'open-manuscript-initiative/open-manuscript-studio'
REF = 'refs/heads/launch/product-hunt-2027-01-07'
SLOTS = {
    'en': ('09:10', 'af0c8440a785301da1d9529355e354683c65c38e7082c5c75911bd017c5c7487'),
    'hu': ('18:00', '2a7a5ebb14fdc8cc208ac5787bfb15bd896f91a4a1af86dc44c6559bfb4670a5'),
}
LINK = 'https://www.producthunt.com/posts/open-manuscript-studio'


def graphql(query, **variables):
    request = Request('https://api.github.com/graphql',
                      data=json.dumps(dict(query=query, variables=variables)).encode(),
                      headers={'Authorization': 'Bearer ' + os.environ['GH_TOKEN'],
                               'Content-Type': 'application/json'})
    with urlopen(request, timeout=30) as response:
        result = json.load(response)
    if result.get('errors'):
        raise RuntimeError([error['message'] for error in result['errors']])
    return result['data']


def approved_copy(lang):
    data = (ROOT / (lang + '.md')).read_bytes()
    if hashlib.sha256(data).hexdigest() != SLOTS[lang][1]:
        raise ValueError('Announcement has changed')
    title, body = data.decode('utf-8').strip().split('\n\n', 1)
    if not title or body.count(LINK) != 2:
        raise ValueError('Invalid copy')
    return title, body


def select_language(event, now):
    if event['ref'] != REF or event['repository']['full_name'] != REPO:
        raise ValueError('Unexpected destination')
    if event.get('created') or event.get('deleted') or event.get('forced'):
        return None
    before, after = event['before'], event['after']
    if not all(re.fullmatch('[a-f0-9]{40}', ref) for ref in (before, after)):
        raise ValueError('Invalid commit range')
    diff = subprocess.check_output(
        ['git', 'diff', '--name-status', before, after, '--'], text=True).strip()
    for lang, (start, _) in SLOTS.items():
        marker = ROOT / (lang + '.publish')
        if diff == 'A\t' + str(marker):
            if now.strftime('%Y-%m-%d') != '2027-01-07' or now.strftime('%H:%M') < start:
                raise ValueError('Outside the approved launch time')
            return lang
    return None


def publish(lang, repo_id, category_id, title, body, url):
    if not re.fullmatch(r'https://www\.producthunt\.com/(?:posts/open-manuscript-studio|products/open-manuscript-studio(?:/launches/open-manuscript-studio)?|launches/open-manuscript-studio)/?', url):
        raise ValueError('Unexpected launch link')
    cursor = None
    while True:
        page = graphql("""
          query($category: ID!, $cursor: String) {
            repository(owner:"open-manuscript-initiative", name:"open-manuscript-studio") {
              discussions(first:100, categoryId:$category, after:$cursor) {
                nodes { title url } pageInfo { endCursor hasNextPage }
              }
            }
          }""", category=category_id, cursor=cursor)['repository']['discussions']
        for item in page['nodes']:
            if item['title'] == title:
                print('Already posted:', item['url'])
                return
        if not page['pageInfo']['hasNextPage']:
            break
        cursor = page['pageInfo']['endCursor']
    result = graphql("""
      mutation($input: CreateDiscussionInput!) {
        createDiscussion(input:$input) { discussion { url } }
      }""", input=dict(repositoryId=repo_id, categoryId=category_id,
                       title=title, body=body.replace(LINK, url),
                       clientMutationId='omi-ph-2027-01-07-' + lang))
    permalink = result['createDiscussion']['discussion']['url']
    print('Posted:', permalink)
    with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as out:
        print(f'[{title}]({permalink})', file=out)


def main():
    event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
    language = select_language(event, datetime.now(ZoneInfo('Europe/Budapest')))
    copies = {lang: approved_copy(lang) for lang in SLOTS}
    repo = graphql("""
      query {
        repository(owner:"open-manuscript-initiative", name:"open-manuscript-studio") {
          id discussionCategories(first:50) { nodes { id name slug } }
        }
      }""")['repository']
    categories = repo['discussionCategories']['nodes']
    match = [c for c in categories if c['slug'] == 'announcements']
    if len(match) != 1:
        raise RuntimeError('No unique Announcements category: ' + str([c['slug'] for c in categories]))
    print('Verified both texts and the Announcements category:', match[0]['name'])
    if language is None:
        print('Validation only. No announcement was requested.')
        return
    url = (ROOT / (language + '.publish')).read_text().strip()
    publish(language, repo['id'], match[0]['id'], *copies[language], url)


if __name__ == '__main__':
    main()
