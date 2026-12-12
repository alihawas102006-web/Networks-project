/**
 * groupsUi.js  (Student 4)  --  "New group" dialog
 * ------------------------------------------------------------------
 * Shows a list of users with check boxes, then POST /api/groups
 * { name, members }. The server adds the creator and tells every member
 * (a "group" envelope), so the group appears on their phones at once.
 */
const GroupsUI = {
  init({ api, me, getUsers, onCreated, onError }) {
    const $ = (id) => document.getElementById(id);
    const dialog = $('groupDialog');
    const errorBox = $('groupError');

    $('newGroupBtn').addEventListener('click', () => {
      errorBox.textContent = '';
      $('groupName').value = '';
      const box = $('groupMembers');
      box.textContent = '';
      const people = getUsers();
      if (people.length < 2) {
        onError('You need at least 2 other registered users to make a group.');
        return;
      }
      for (const username of people) {
        const label = document.createElement('label');
        label.className = 'member';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = username;
        label.append(cb, document.createTextNode(' ' + username));
        box.appendChild(label);
      }
      dialog.showModal();
    });

    $('groupCancelBtn').addEventListener('click', () => dialog.close());

    $('groupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('groupName').value.trim();
      const members = [...$('groupMembers').querySelectorAll('input:checked')].map((cb) => cb.value);
      if (!name) { errorBox.textContent = 'Give the group a name.'; return; }
      if (members.length < 2) { errorBox.textContent = 'Pick at least 2 members.'; return; }
      try {
        const group = await api('/api/groups', { method: 'POST', body: JSON.stringify({ name, members }) });
        dialog.close();
        onCreated(group);
      } catch (err) {
        errorBox.textContent = err.message;
      }
    });
  },
};

window.GroupsUI = GroupsUI;
